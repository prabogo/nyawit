import { describe, expect, it } from "bun:test";

import {
  runStatusLabel,
  runStatusTone,
  runStatusVariant,
  describeRunSummary,
  describeHttpCall,
  describeRunCounts,
  describeRunProgress,
  formatBody,
  formatDuration,
  MAX_BODY_DISPLAY,
  formatElapsedClock,
  formatEnvBlock,
  inferSuiteKey,
  isProblemCall,
  missingEnvKeys,
  parseSuiteForm,
  parseSpecForm,
  parseEnvBlock,
  specPathFromName,
  toPascalCase,
  runReadiness,
  shortenUrl,
  specHealthStatus,
  testStateTone,
  FALLBACK_CATALOG,
} from "../src/lib/suite";


describe("spec status presentation", () => {
  it("labels a status from the catalogue", () => {
    expect(runStatusLabel("passed")).toBe("Passed");
    expect(runStatusLabel("unavailable")).toBe("No runner");
    expect(runStatusLabel("mystery")).toBe("mystery");
    expect(runStatusLabel(null)).toBe("Unknown");
  });

  it("tones unavailable as muted, not as a warning", () => {
    expect(runStatusTone("unavailable")).toBe("muted");
    expect(runStatusTone("passed")).toBe("ok");
    expect(runStatusTone("failed")).toBe("bad");
    expect(runStatusTone("errored")).toBe("warn");
    expect(runStatusTone("running")).toBe("progress");
  });

  it("maps a tone to a badge variant", () => {
    expect(runStatusVariant("ok")).toBe("success");
    expect(runStatusVariant("bad")).toBe("error");
    expect(runStatusVariant("warn")).toBe("warning");
    expect(runStatusVariant("progress")).toBe("info");
    expect(runStatusVariant("muted")).toBe("default");
  });

  it("tones a per-test state", () => {
    expect(testStateTone("passed")).toBe("ok");
    expect(testStateTone("failed")).toBe("bad");
    expect(testStateTone("pending")).toBe("warn");
    expect(testStateTone("skipped")).toBe("muted");
  });

  it("ships a fallback catalogue with the backend's labels", () => {
    const labels = FALLBACK_CATALOG.statuses.map((entry) => entry.label);
    expect(labels).toContain("Passed");
    expect(labels).toContain("No runner");
    expect(FALLBACK_CATALOG.browsers.map((entry) => entry.value)).toContain(
      "chromium",
    );
  });
});

describe("spec summaries", () => {
  it("describes a run set readably", () => {
    expect(describeRunSummary({
      total: 0,
      passed: 0,
      failed: 0,
      errored: 0,
      running: 0,
      unavailable: 0,
      cancelled: 0,
      latestStatus: null,
    })).toBe("No run yet");

    expect(
      describeRunSummary({
        total: 3,
        passed: 2,
        failed: 1,
        errored: 0,
        running: 0,
        unavailable: 0,
        cancelled: 0,
        latestStatus: "failed",
      }),
    ).toBe("3 runs · 2 passed · 1 failed");
  });

  it("singularises a single run", () => {
    expect(
      describeRunSummary({
        total: 1,
        passed: 1,
        failed: 0,
        errored: 0,
        running: 0,
        unavailable: 0,
        cancelled: 0,
        latestStatus: "passed",
      }),
    ).toBe("1 run · 1 passed");
  });

  it("describes a run's counts", () => {
    const base = {
      id: "r1",
      specId: "s1",
      specName: "a",
      specPath: "e2e/a.spec.ts",
      suiteId: "p1",
      suiteKey: "demo",
      status: "failed" as const,
      browser: "chromium",
      durationMs: 100,
      failedTestName: "x",
      triggeredBy: null,
      startedAt: null,
      finishedAt: null,
      createdAt: null,
    };

    expect(
      describeRunCounts({ ...base, totalTests: 3, passedTests: 2, failedTests: 1, pendingTests: 0 }),
    ).toBe("3 tests · 1 failed");

    expect(
      describeRunCounts({ ...base, totalTests: 1, passedTests: 1, failedTests: 0, pendingTests: 0 }),
    ).toBe("1 test");
  });

  it("does not inherit a stale green when the last run was unavailable", () => {
    expect(specHealthStatus({ lastStatus: "unavailable" })).toBe("unavailable");
    expect(specHealthStatus({ lastStatus: null })).toBeNull();
  });
});

describe("spec formatting", () => {
  it("formats a duration", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(250)).toBe("250ms");
    expect(formatDuration(1_500)).toBe("1.5s");
    expect(formatDuration(125_000)).toBe("2m 05s");
  });

  it("formats an elapsed clock as m:ss, never a dash", () => {
    expect(formatElapsedClock(0)).toBe("0:00");
    expect(formatElapsedClock(7_400)).toBe("0:07");
    expect(formatElapsedClock(60_000)).toBe("1:00");
    expect(formatElapsedClock(725_000)).toBe("12:05");
    expect(formatElapsedClock(-500)).toBe("0:00");
  });

  it("names what a run request is doing, and stops promising a minute", () => {
    expect(describeRunProgress(0)).toContain("Sending the run");
    expect(describeRunProgress(5_000)).toContain("The runner is starting up");
    expect(describeRunProgress(30_000)).toContain("running the spec");
    expect(describeRunProgress(90_000)).toContain("Still running");
  });

  it("shortens a URL to its path", () => {
    expect(shortenUrl("https://x.example.com/v3/reserve-stock")).toBe(
      "/v3/reserve-stock",
    );
    expect(shortenUrl("https://x.example.com/?a=1")).toBe("/?a=1");
    expect(shortenUrl("not a url")).toBe("not a url");
  });

  it("describes an HTTP call", () => {
    expect(
      describeHttpCall({
        method: "POST",
        url: "https://x.example.com/v3/reserve-stock",
        status: 200,
        durationMs: 12,
      }),
    ).toBe("POST /v3/reserve-stock → 200");

    expect(
      describeHttpCall({
        method: "GET",
        url: "https://x.example.com/health",
        status: null,
        durationMs: null,
      }),
    ).toBe("GET /health → no response");
  });

  it("flags a problem call", () => {
    const call = { method: "GET", url: "https://x/a", status: 200, durationMs: 1 };
    expect(isProblemCall(call)).toBe(false);
    expect(isProblemCall({ ...call, status: 500 })).toBe(true);
    expect(isProblemCall({ ...call, status: null })).toBe(true);
    expect(isProblemCall({ ...call, error: "ECONNREFUSED" })).toBe(true);
  });

  it("pretty-prints a body, or returns it verbatim when it is not JSON", () => {
    expect(formatBody('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(formatBody("plain text")).toBe("plain text");
    expect(formatBody(null)).toBeNull();
    expect(formatBody("")).toBeNull();
  });

  it("truncates only the displayed body, not the stored evidence", () => {
    const long = "x".repeat(MAX_BODY_DISPLAY + 100);
    const formatted = formatBody(long);

    expect(formatted).toContain("… (truncated for display");
    expect(formatted!.length).toBeLessThan(long.length);
  });
});

describe("spec env blocks", () => {
  it("parses KEY=value lines", () => {
    expect(parseEnvBlock("url_x=https://x\ntoken_x=abc")).toEqual({
      url_x: "https://x",
      token_x: "abc",
    });
  });

  it("ignores blanks and comments, and keeps everything after the first =", () => {
    const parsed = parseEnvBlock(
      ["# a comment", "", "token=abc=def", "  ", "no-equals-sign", "k=v"].join("\n"),
    );

    expect(parsed).toEqual({ token: "abc=def", k: "v" });
  });

  it("handles CRLF and a missing value", () => {
    expect(parseEnvBlock("a=1\r\nb=")).toEqual({ a: "1", b: "" });
  });

  it("round-trips through the textarea format", () => {
    const env = { a: "1", b: "2" };
    expect(parseEnvBlock(formatEnvBlock(env))).toEqual(env);
  });

  it("returns an empty map for an empty block", () => {
    expect(parseEnvBlock(null)).toEqual({});
    expect(parseEnvBlock("")).toEqual({});
  });
});

describe("spec form parsing", () => {
  function form(entries: Record<string, string>): FormData {
    const data = new FormData();
    for (const [key, value] of Object.entries(entries)) {
      data.set(key, value);
    }
    return data;
  }

  it("parses a suite form, defaulting the name to the key", () => {
    const parsed = parseSuiteForm(
      form({
        key: "demo",
        env: "url_demo=https://x\ntenant_id=t1",
      }),
    );

    expect(parsed.key).toBe("demo");
    expect(parsed.name).toBe("demo");
    expect(parsed.env).toEqual({ url_demo: "https://x", tenant_id: "t1" });
    expect(parsed.baseUrl).toBeNull();
  });

  it("keeps an explicit suite name", () => {
    const parsed = parseSuiteForm(
      form({ key: "ne d", name: "NED", baseUrl: "  https://ned  " }),
    );
    expect(parsed.name).toBe("NED");
    expect(parsed.baseUrl).toBe("https://ned");
  });

  it("collects a base URL per environment", () => {
    const parsed = parseSuiteForm(
      form({
        key: "demo",
        baseUrl: "https://dev.example.com",
        "baseUrlByEnvironment.staging": "  https://staging.example.com ",
        "baseUrlByEnvironment.prod": "https://example.com",
        "baseUrlByEnvironment.sandbox": "   ",
      }),
    );

    expect(parsed.baseUrl).toBe("https://dev.example.com");
    expect(parsed.baseUrlByEnvironment).toEqual({
      staging: "https://staging.example.com",
      prod: "https://example.com",
    });
  });

  it("derives the spec name and path from the name", () => {
    const parsed = parseSpecForm(
      form({
        suiteId: "p1",
        name: "orders list",
        content: "// spec",
      }),
    );

    expect(parsed.suiteId).toBe("p1");
    expect(parsed.name).toBe("OrdersList");
    expect(parsed.path).toBe("e2e/OrdersList.spec.ts");
    expect(parsed.content).toBe("// spec");
  });

  it("keeps an explicit spec name and its env", () => {
    const parsed = parseSpecForm(
      form({
        suiteId: "p1",
        name: "custom check",
        content: "// a",
        specEnv: "location_code=LOC01",
      }),
    );

    expect(parsed.name).toBe("CustomCheck");
    expect(parsed.path).toBe("e2e/CustomCheck.spec.ts");
    expect(parsed.env).toEqual({ location_code: "LOC01" });
  });

  it("defaults a spec to green and keeps an explicit stage", () => {
    const base = { suiteId: "p1", name: "orders", content: "// spec" };

    expect(parseSpecForm(form(base)).stage).toBe("green");
    expect(parseSpecForm(form({ ...base, stage: "red" })).stage).toBe(
      "red",
    );
    expect(parseSpecForm(form({ ...base, stage: "blue" })).stage).toBe(
      "green",
    );
  });
});

describe("spec organisation", () => {
  it("infers a suite key from url_<app>", () => {
    expect(inferSuiteKey({ url_demo: "x" })).toBe("demo");
    expect(inferSuiteKey({ token_demo: "x" })).toBeNull();
    expect(inferSuiteKey({})).toBeNull();
  });

  it("derives one PascalCase identity and path from a name", () => {
    expect(toPascalCase("creates an order")).toBe("CreatesAnOrder");
    expect(toPascalCase("reserveStock")).toBe("ReserveStock");
    expect(toPascalCase("API check")).toBe("ApiCheck");
    expect(specPathFromName("creates an order")).toBe("e2e/CreatesAnOrder.spec.ts");
  });
});

describe("spec readiness", () => {
  it("lists the env keys that are still blank", () => {
    const keys = missingEnvKeys({
      id: "p1",
      key: "demo",
      name: "Demo",
      baseUrl: null,
      env: { url_demo: "", token_demo: "set", tenant_id: "  " },
      browser: null,
      specPattern: "e2e/**/*.spec.ts",
      description: null,
      metadata: {},
      specCount: 0,
      createdAt: null,
      updatedAt: null,
    });

    expect(keys).toEqual(["tenant_id", "url_demo"]);
  });

  it("refuses to call a run ready without a runner", () => {
    const readiness = runReadiness({ runnerConfigured: false, suite: null });
    expect(readiness.ready).toBe(false);
    expect(readiness.reason).toContain("runner");
  });

  it("refuses to call a run ready with a blank credential", () => {
    const readiness = runReadiness({
      runnerConfigured: true,
      suite: { env: { url_demo: "", token_demo: "abc" }, baseUrl: null },
    });

    expect(readiness.ready).toBe(false);
    expect(readiness.reason).toContain("url_demo");
    expect(readiness.reason).not.toContain("tenant_id");
  });

  it("is ready with a runner and no blank credentials", () => {
    const readiness = runReadiness({
      runnerConfigured: true,
      suite: { env: { url_demo: "https://x", token_demo: "abc" }, baseUrl: null },
    });

    expect(readiness.ready).toBe(true);
    expect(readiness.reason).toBeNull();
  });

  it("is ready when the spec has no suite (a deleted suite)", () => {
    expect(runReadiness({ runnerConfigured: true, suite: null }).ready).toBe(true);
  });
});
