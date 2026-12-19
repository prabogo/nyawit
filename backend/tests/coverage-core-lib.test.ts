import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  ConfigError,
  liveViewUrl,
  loadEnv,
  parseBytes,
  recordingViewUrl,
  runnerConfigStatus,
  toAssetConfig,
  toAuthConfig,
  toEvidenceConfig,
  toRecordConfig,
  toRunnerConfig,
  toSecretsConfig,
} from "../src/config";
import { actorOf } from "../src/lib/credential";
import {
  dynamicValueProblem,
  isDynamicValueName,
} from "../src/lib/dynamic-values";
import {
  baseUrlForEnvironment,
  parseBaseUrlByEnvironment,
  parseEnvByEnvironment,
  parseEnvMap,
} from "../src/lib/env-layers";
import {
  createRecordingRunner,
  type RecordingEvents,
  type RecordedStep,
} from "../src/lib/recording";
import {
  defaultObjectStoreConfig,
  putObject,
  readObject,
  removeObject,
  sha256Of,
} from "../src/lib/object-store";
import {
  isSensitiveKey,
  redactConsoleMessage,
  redactConsoleMessages,
  redactEnv,
  redactHttpCall,
  redactHttpCalls,
  redactString,
  REDACTED,
} from "../src/lib/redaction";
import { sanitizeJson, jsonbParam } from "../src/lib/sanitize";
import {
  buildWorkspace,
  specArgument,
  workspaceName,
} from "../src/lib/workspace";
import {
  assetIdsInMetadata,
  assetIdsInTest,
  envRefsIn,
  envRefsInTest,
  isBlueprintType,
  type BlueprintTest,
} from "../src/lib/spec-blueprint-model";
import { generateSpecSource } from "../src/lib/spec-blueprint-generator";
import { blueprintSchema } from "../src/lib/spec-blueprint-validation";
import {
  requestId,
  requestLogger,
} from "../src/middleware/observability";
import type { AppBindings, AuthenticatedUser } from "../src/types";

const base = {
  OIDC_ISSUER: "https://sso.example.com/application/o/nyawit/",
  OIDC_CLIENT_ID: "client-abc",
  DATABASE_URL: "postgres://nyawit:nyawit@127.0.0.1:5432/nyawit",
};

function env(overrides: Record<string, string> = {}) {
  return loadEnv({ ...base, ...overrides });
}

function rawRejection(value: string): Error {
  return value as unknown as Error;
}

async function rejectionOf(value: unknown): Promise<unknown> {
  try {
    await Promise.resolve(value);
  } catch (error) {
    return error;
  }
  return undefined;
}

async function expectRejects(
  promise: Promise<unknown>,
  expected?: string,
): Promise<void> {
  const error = await rejectionOf(promise);
  expect(error).toBeInstanceOf(Error);
  if (expected !== undefined) {
    expect((error as Error).message).toContain(expected);
  }
}

describe("config coverage", () => {
  it("throws when OIDC config is requested for a local-auth env", () => {
    const local = loadEnv({
      AUTH_MODE: "local",
      LOCAL_AUTH_TOKEN: "token",
      DATABASE_URL: base.DATABASE_URL,
    });
    expect(() => toAuthConfig(local)).toThrow(ConfigError);
  });

  it("reports bad byte sizes", () => {
    expect(() => parseBytes("lots")).toThrow(ConfigError);
    expect(parseBytes(" 1.5 kb ")).toBe(1536);
  });

  it("builds asset, evidence, record and secrets configs", () => {
    const envWithFiles = env({
      ASSETS_MAX_BYTES: "2mb",
      ASSETS_MAX_TOTAL_BYTES: "1gb",
      ASSETS_ALLOWED_TYPES: " .PDF, png ,,JPG ",
      EVIDENCE_SIGNING_KEY: "secret",
      EVIDENCE_SIGNING_KEY_ID: "k1",
      SECRETS_MASTER_KEY: "master",
      SECRETS_MASTER_KEY_ID: "sk1",
      SECRETS_AGE_RECIPIENT: "age1x",
      SECRETS_AGE_IDENTITY_FILE: "/tmp/id",
      LIVE_RECORD_PUBLIC_URL: "https://record.example.com/base/",
      LIVE_VNC_PASSWORD: "pw",
    });

    expect(toAssetConfig(envWithFiles)).toEqual({
      dir: "/data/assets",
      maxBytes: 2 * 1024 * 1024,
      maxTotalBytes: 1024 ** 3,
      allowedExtensions: ["pdf", "png", "jpg"],
    });
    expect(toAssetConfig(env({})).allowedExtensions).not.toContain("svg");
    expect(toEvidenceConfig(env({}))).toEqual({
      dir: "/data/evidence",
      keyId: "default",
      signingKey: null,
    });
    expect(toSecretsConfig(envWithFiles)).toEqual({
      provider: "local",
      keyId: "sk1",
      masterKey: "master",
      ageRecipient: "age1x",
      ageIdentityFile: "/tmp/id",
    });

    const record = toRecordConfig(envWithFiles);
    expect(record.enabled).toBe(true);
    expect(record.viewerUrl).toContain("/base/vnc.html");
    expect(record.viewerUrl).toContain("password=pw");
    expect(record.timeoutSeconds).toBe(600);
    expect(record.maxSteps).toBe(200);
  });

  it("normalises recording viewer URLs", () => {
    expect(recordingViewUrl(env())).toBeNull();
    const normal = new URL(
      recordingViewUrl(env({ LIVE_RECORD_PUBLIC_URL: "http://live.example" }))!,
    );
    expect(normal.pathname).toBe("/vnc.html");
    expect(normal.searchParams.get("view_only")).toBe("false");
    const slash = new URL(
      recordingViewUrl(
        env({ LIVE_RECORD_PUBLIC_URL: "http://live.example/" }),
      )!,
    );
    expect(slash.pathname).toBe("/vnc.html");
    const explicit = new URL(
      recordingViewUrl(
        env({ LIVE_RECORD_PUBLIC_URL: "http://live.example/x/vnc.html" }),
      )!,
    );
    expect(explicit.pathname).toBe("/x/vnc.html");
  });

  it("resolves runner configs and status", () => {
    const http = toRunnerConfig(
      env({
        RUNNER_URL: "http://runner:4000",
        RUNNER_TOKEN: "tok",
        RUN_TIMEOUT_SECONDS: "12",
      }),
    );
    expect(http).toEqual({
      kind: "http",
      url: "http://runner:4000",
      token: "tok",
      timeoutMs: 12000,
    });
    expect(runnerConfigStatus(
      env({
        RUNNER_URL: "http://runner:4000",
        RUN_TIMEOUT_SECONDS: "12",
      }),
    )).toEqual({
      configured: true,
      kind: "http",
      missing: [],
      timeoutSeconds: 12,
    });

    const localEnv = env({
      RUNNER_MODE: "local",
      RUNNER_BIN: "/usr/bin/playwright",
      RUNNER_WORK_DIR: "/tmp/work",
    });
    expect(toRunnerConfig(localEnv)).toEqual({
      kind: "local",
      binary: "/usr/bin/playwright",
      workDir: "/tmp/work",
      timeoutMs: 300000,
    });
    expect(runnerConfigStatus(localEnv)).toMatchObject({
      configured: true,
      kind: "local",
      missing: [],
    });

    expect(toRunnerConfig(env({ RUNNER_MODE: "local" }))).toBeNull();
    expect(runnerConfigStatus(env({ RUNNER_MODE: "local" })).missing).toEqual([
      "RUNNER_BIN",
    ]);
    expect(runnerConfigStatus(env({})).missing).toEqual(["RUNNER_URL"]);
    expect(liveViewUrl(env())).toBeNull();
  });
});

describe("small pure helpers", () => {
  it("covers credential actor labels", () => {
    const baseUser: AuthenticatedUser = {
      subject: "user-1",
      groups: [],
      claims: {},
    };
    expect(actorOf(baseUser)).toBe("user-1");
    expect(
      actorOf({
        ...baseUser,
        authMethod: "api_token",
        claims: { token_name: "ci" },
      }),
    ).toBe("user-1 via api-token:ci");
    expect(
      actorOf({
        ...baseUser,
        authMethod: "api_token",
        claims: { token_name: 42 },
      }),
    ).toBe("user-1 via api-token");
  });

  it("explains unknown dynamic values and validates names", () => {
    expect(dynamicValueProblem("NOPE")).toContain("not a dynamic value");
    expect(dynamicValueProblem("RANDINT")).toBeNull();
    expect(dynamicValueProblem("RANDINT", "4")).toBeNull();
    expect(isDynamicValueName("randhex")).toBe(true);
  });

  it("handles malformed JSON in env layers", () => {
    expect(parseEnvMap("{bad")).toEqual({});
    expect(parseEnvByEnvironment("nope")).toEqual({});
    expect(parseBaseUrlByEnvironment("[1]")).toEqual({});
    expect(parseEnvMap({ a: 1, b: false, c: { x: 1 }, d: null })).toEqual({
      a: "1",
      b: "false",
      c: '{"x":1}',
    });
    expect(parseEnvMap({ fn: () => undefined })).toEqual({ fn: "" });
    expect(baseUrlForEnvironment(" https://base ", null, "dev")).toBe(
      "https://base",
    );
  });

  it("redacts headers, deepest JSON, arrays and plain text", () => {
    expect(isSensitiveKey("apiKey")).toBe(true);
    expect(isSensitiveKey("tenant")).toBe(false);
    const headerResult = redactHttpCall({
      method: "GET",
      url: "https://x",
      status: 200,
      durationMs: 1,
      requestHeaders: { "x-trace": "Bearer abc123", plain: "ok" },
      responseHeaders: undefined,
    });
    expect(headerResult.value.requestHeaders).toEqual({
      "x-trace": REDACTED,
      plain: "ok",
    });
    expect(headerResult.count).toBe(1);

    const deep = { a: { b: { c: { d: { e: { f: { g: { h: { i: { j: { k: { l: { m: { n: "Bearer x" } } } } } } } } } } } } } };
    const arrayBody = redactHttpCall({
      method: "POST",
      url: "https://x",
      status: 200,
      durationMs: 1,
      requestBody: JSON.stringify([
        { token: "t", count: 2, ok: true, nothing: null },
        { nested: ["Bearer abc"] },
      ]),
      responseBody: "{not json Bearer abc",
    });
    expect(arrayBody.value.requestBody).toContain(REDACTED);
    expect(arrayBody.value.responseBody).toContain(REDACTED);

    const deepResult = redactHttpCall({
      method: "POST",
      url: "https://x",
      status: 200,
      durationMs: 1,
      requestBody: JSON.stringify(deep),
    });
    expect(deepResult.value.requestBody).toContain(REDACTED);

    const nullBody = redactHttpCall({
      method: "GET",
      url: "https://x",
      status: 200,
      durationMs: 1,
      requestHeaders: null,
      responseHeaders: null,
      requestBody: null,
      responseBody: undefined,
      error: "Bearer abc",
    });
    expect(nullBody.value.error).toBe(REDACTED);
    expect(nullBody.count).toBe(1);

    const noError = redactHttpCall({
      method: "GET",
      url: "https://x",
      status: 200,
      durationMs: 1,
    });
    expect(noError.value.error).toBeUndefined();

    const consoleMessages = redactConsoleMessages([
      {
        kind: "console",
        level: "log",
        text: "Bearer abc",
        location: null,
        stack: null,
        at: "2026-01-01T00:00:00.000Z",
      },
      {
        kind: "pageerror",
        level: "error",
        text: "plain",
        location: "Bearer loc",
        stack: "Bearer stack",
        at: "2026-01-01T00:00:00.000Z",
      },
    ]);
    expect(consoleMessages.count).toBe(3);
    expect(
      redactConsoleMessage({
        kind: "console",
        level: "log",
        text: "plain",
        location: null,
        stack: null,
        at: "2026-01-01T00:00:00.000Z",
      }).count,
    ).toBe(0);
    expect(redactString("eyJhbGciOi.eyJzdWIi.sig").value).toBe(REDACTED);
    expect(redactEnv({ token: "x", plain: "Bearer y" }).count).toBe(2);
    expect(redactHttpCalls([]).count).toBe(0);
    expect(
      redactHttpCalls([
        {
          method: "GET",
          url: "https://x",
          status: 200,
          durationMs: 1,
          requestHeaders: { authorization: "Bearer abc" },
        },
      ]).count,
    ).toBe(1);
  });

  it("sanitises values and JSON params", () => {
    expect(
      sanitizeJson({ "a\u0000b": "x\u0000y", list: ["z\u0000"] }) as unknown,
    ).toEqual({ ab: "xy", list: ["z"] });
    expect(jsonbParam({ a: "b" })).toBe('{"a":"b"}');
  });
});

describe("recording runner coverage", () => {
  it("calls every runner endpoint and handles failures", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const okFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const path = new URL(url).pathname;
      if (path === "/record/start") return Response.json({ sessionId: "s1" });
      if (path === "/record/events") {
        return Response.json({
          steps: [],
          pendingFileChooser: false,
          done: false,
        } satisfies RecordingEvents);
      }
      if (path === "/record/file") return Response.json({ ok: true });
      if (path === "/record/stop") {
        return Response.json({
          steps: [] as RecordedStep[],
        });
      }
      return new Response("missing", { status: 404 });
    }) as unknown as typeof fetch;

    const recorder = createRecordingRunner(
      { url: "http://runner.example/", token: "secret", startTimeoutMs: 1234 },
      okFetch,
    );
    const started = await recorder.start({
      url: "https://app.example",
      browser: "firefox",
    });
    expect(started).toEqual({ ok: true, value: { sessionId: "s1" } });
    expect(calls[0]!.url).toBe("http://runner.example/record/start");
    expect(calls[0]!.init.method).toBe("POST");
    expect((calls[0]!.init.headers as Record<string, string>)["x-runner-token"]).toBe(
      "secret",
    );
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      url: "https://app.example",
      browser: "firefox",
    });

    expect(await recorder.events(-5)).toEqual({
      ok: true,
      value: { steps: [], pendingFileChooser: false, done: false },
    });
    expect(calls[1]!.url).toBe("http://runner.example/record/events?since=0");
    expect(calls[1]!.init.method).toBe("GET");

    expect(
      await recorder.setFile({
        assetId: "asset_1",
        fileName: "a.txt",
        dataBase64: "YQ==",
      }),
    ).toEqual({ ok: true, value: { ok: true } });
    expect(calls[2]!.url).toBe("http://runner.example/record/file");

    expect(await recorder.stop()).toEqual({ ok: true, value: { steps: [] } });
    expect(calls[3]!.url).toBe("http://runner.example/record/stop");

    const anyRecorder = createRecordingRunner({ url: "http://x", token: null });
    expect(anyRecorder).toBeDefined();

    const errorFetch = ((url: string) => {
      if (url.startsWith("http://runner.example/error")) {
        return Promise.resolve(
          Response.json({ error: "bad request" }, { status: 400 }),
        );
      }
      if (url.startsWith("http://runner.example/text")) {
        return Promise.resolve(new Response("not json", { status: 503 }));
      }
      if (url.startsWith("http://runner.example/throw")) {
        return Promise.reject(new Error("offline"));
      }
      return Promise.reject(rawRejection("raw failure"));
    }) as unknown as typeof fetch;
    const failing = createRecordingRunner(
      { url: "http://runner.example/error", token: null },
      errorFetch,
    );
    const errorBody = await failing.events(0);
    expect(errorBody).toEqual({
      ok: false,
      status: 400,
      error: "bad request",
    });

    const textFail = createRecordingRunner(
      { url: "http://runner.example/text", token: null },
      errorFetch,
    );
    expect(await textFail.events(0)).toEqual({
      ok: false,
      status: 503,
      error: "Runner responded with 503",
    });

    const throwFail = createRecordingRunner(
      { url: "http://runner.example/throw", token: null },
      errorFetch,
    );
    const thrown = await throwFail.events(0);
    expect(thrown.ok).toBe(false);
    if (!thrown.ok) {
      expect(thrown.status).toBe(502);
      expect(thrown.error).toBe("Runner unreachable: offline");
    }

    const rawFail = createRecordingRunner(
      { url: "http://runner.example/raw", token: null },
      errorFetch,
    );
    const raw = await rawFail.events(0);
    expect(raw.ok).toBe(false);
    if (!raw.ok) {
      expect(raw.error).toBe("Runner unreachable");
    }
  });
});

describe("object store coverage", () => {
  it("covers default config and invalid paths", async () => {
    const previous = process.env.SCREENSHOTS_DIR;
    try {
      delete process.env.SCREENSHOTS_DIR;
      expect(defaultObjectStoreConfig().dir).toBe(
        join(tmpdir(), "nyawit-screenshots"),
      );
      process.env.SCREENSHOTS_DIR = "/tmp/custom-shots";
      expect(defaultObjectStoreConfig().dir).toBe("/tmp/custom-shots");
    } finally {
      if (previous === undefined) delete process.env.SCREENSHOTS_DIR;
      else process.env.SCREENSHOTS_DIR = previous;
    }

    const dir = await mkdtemp(join(tmpdir(), "nyawit-objects-"));
    try {
      const data = new TextEncoder().encode("invalid-root-test");
      await expectRejects(
        putObject({ dir: "/" }, data),
        "Invalid object storage path",
      );
      expect(await readObject({ dir }, "a\0b")).toBeNull();
      expect(await readObject({ dir }, "")).toBeNull();
      await removeObject({ dir }, null);
      await removeObject({ dir }, "");
      await removeObject({ dir }, "a\0b");
      await removeObject({ dir }, "missing/path");

      const stored = await putObject({ dir }, data);
      expect(stored.sha256).toBe(sha256Of(data));
      expect(await readObject({ dir }, stored.storagePath)).not.toBeNull();
      await removeObject({ dir }, stored.storagePath);
      expect(await readObject({ dir }, stored.storagePath)).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("cleans up temp files and rethrows when writing fails", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nyawit-objects-fail-"));
    const data = new TextEncoder().encode("write-failure-object");
    const sha = sha256Of(data);
    const bucket = join(dir, sha.slice(0, 2));
    try {
      await mkdir(bucket, { recursive: true });
      await chmod(bucket, 0o500);
      await expectRejects(putObject({ dir }, data));
    } finally {
      await chmod(bucket, 0o700).catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("workspace coverage", () => {
  it("includes assets in the workspace manifest", () => {
    const files = buildWorkspace({
      specPath: "e2e/a.spec.ts",
      content: "// spec",
      baseUrl: null,
      defaultCommandTimeoutMs: 5000,
      assets: [
        {
          id: "asset/one",
          fileName: "my file.pdf",
          dataBase64: "YQ==",
        },
        {
          id: "asset_two",
          fileName: "",
          dataBase64: "Yg==",
        },
      ],
    });

    const paths = files.map((file) => file.path);
    expect(paths).toContain("qa-assets/asset-one-my-file.pdf.b64");
    expect(paths).toContain("qa-assets/asset_two-file.b64");
    const manifest = files.find((file) => file.path === "qa/assets.json");
    expect(JSON.parse(manifest!.content)).toEqual({
      "asset/one": {
        path: "qa-assets/asset-one-my-file.pdf.b64",
        fileName: "my file.pdf",
      },
      asset_two: {
        path: "qa-assets/asset_two-file.b64",
        fileName: "file",
      },
    });
    const config = files.find((file) => file.path === "playwright.config.js");
    expect(config!.content).toContain('|| "" || undefined');
    expect(config!.content).toContain("QA_TIMEOUT_MS || 5000");
  });

  it("builds spec arguments and workspace names", () => {
    expect(specArgument("e2e/a.spec.ts")).toBe("e2e/a.spec.ts");
    expect(workspaceName("suite key!", "e2e/deep/my spec.spec.ts")).toBe(
      "suite-key--my-spec.spec.ts",
    );
  });
});

describe("blueprint coverage", () => {
  it("covers all blueprint model helpers", () => {
    expect(envRefsIn("$a and $b")).toEqual(["a", "b"]);
    const graphql: BlueprintTest = {
      type: "graphql",
      title: "Query",
      url: "/graphql/$tenant",
      query: "query { x }",
      variables: '{"tenant":"$tenant"}',
      expectedStatus: 200,
      assertions: [{ path: "body.data.id", op: "eq", value: "$expected" }],
    };
    expect(envRefsInTest(graphql).sort()).toEqual(["expected", "tenant"]);
    expect(
      envRefsInTest({ ...graphql, variables: null }),
    ).toEqual(["tenant", "expected"]);

    const scenario: BlueprintTest = {
      type: "ui-scenario",
      title: "Upload",
      steps: [
        {
          action: "uploadFile",
          strategy: "label",
          target: "File",
          value: "",
          present: true,
          assetId: " asset_1 ",
        },
        {
          action: "uploadFile",
          strategy: "label",
          target: "File",
          value: "",
          present: true,
          assetId: "asset_1",
        },
        {
          action: "click",
          strategy: "label",
          target: "Go",
          value: "",
          present: true,
          assetId: "ignored",
        },
      ],
    };
    expect(assetIdsInTest(scenario)).toEqual(["asset_1"]);
    expect(assetIdsInTest(graphql)).toEqual([]);
    expect(assetIdsInMetadata({ assets: ["a", "a", 1, "b"] })).toEqual([
      "a",
      "b",
    ]);
    expect(assetIdsInMetadata({ assets: "a" })).toEqual([]);
    expect(isBlueprintType("api")).toBe(true);
    expect(isBlueprintType("nope")).toBe(false);
  });

  it("covers generator branches for assertions, actions and edge values", () => {
    const source = generateSpecSource({
      name: "Edge",
      specPath: "bare.spec.ts",
      test: {
        type: "api",
        title: "Edge",
        method: "POST",
        url: "",
        headers: [],
        body: "{not json",
        expectedStatus: 200,
        assertions: [
          { path: "body.a", op: "ne", value: "x" },
          { path: "body.a", op: "contains", value: "x" },
          { path: "body.a", op: "absent", value: null },
          { path: "body.a", op: "matches", value: "^x$" },
          { path: "body.a", op: "lt", value: "5" },
          { path: "body.a", op: "eq", value: null },
          { path: "body.a", op: "eq", value: "true" },
        ],
      },
    });
    expect(source).toContain('"../qa/fixture"');
    expect(source).toContain('url: ""');
    expect(source).toContain('data: "{not json"');
    expect(source).toContain(".not.toBe(");
    expect(source).toContain(".toContain(");
    expect(source).toContain(".toBeUndefined()");
    expect(source).toContain(".toMatch(new RegExp(");
    expect(source).toContain(".toBeLessThan(Number(5))");
    expect(source).toContain(".toBe(null)");
    expect(source).toContain(".toBe(true)");

    const scenarioSource = generateSpecSource({
      name: "Actions",
      test: {
        type: "ui-scenario",
        title: "Actions",
        steps: [
          {
            action: "uncheck",
            strategy: "label",
            target: "Remember",
            value: "",
            present: true,
          },
          {
            action: "fill",
            strategy: "testid",
            target: "name",
            value: "",
            present: true,
          },
        ],
      },
    });
    expect(scenarioSource).toContain("await qa.check({ strategy: \"label\", target: \"Remember\" }, false);");
    expect(scenarioSource).toContain('await qa.fill({ strategy: "testid", target: "name" }, "");');

    const graphqlNoVars = generateSpecSource({
      name: "Gql",
      test: {
        type: "graphql",
        title: "Gql",
        url: "/graphql",
        query: "{ x }",
        variables: null,
        expectedStatus: null,
        assertions: [],
      },
    });
    expect(graphqlNoVars).not.toContain("variables:");

    const parsed = blueprintSchema.parse({
      suiteId: "p1",
      path: "e2e/Test.spec.ts",
      name: "Test",
      description: null,
      env: {},
      test: {
        type: "api",
        method: "GET",
        url: "/",
        headers: [],
        body: '{"a":[],"b":{},"c":null}',
        expectedStatus: null,
        assertions: [],
      },
    });
    expect(parsed.name).toBe("Test");
    const nullSource = generateSpecSource({
      name: "Nulls",
      test: {
        type: "api",
        title: "Nulls",
        method: "GET",
        url: "/",
        headers: [],
        body: '{"a":[],"b":{},"c":null}',
        expectedStatus: null,
        assertions: [],
      },
    });
    expect(nullSource).toContain("[]");
    expect(nullSource).toContain("{}");
    expect(nullSource).toContain("null");

    const originalParse = JSON.parse;
    try {
      JSON.parse = ((text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown) =>
        text === "__undefined__"
          ? undefined
          : (originalParse(text, reviver as never) as unknown)) as typeof JSON.parse;
      const fallback = generateSpecSource({
        name: "Fallback",
        test: {
          type: "api",
          title: "Fallback",
          method: "GET",
          url: "/",
          headers: [],
          body: "__undefined__",
          expectedStatus: 200,
          assertions: [],
        },
      });
      expect(fallback).toContain("data: null");
    } finally {
      JSON.parse = originalParse;
    }

    const singleGraphql = generateSpecSource({
      name: "Boolean",
      test: {
        type: "graphql",
        title: "Boolean",
        url: "/gql",
        query: "{ x }",
        variables: "true",
        expectedStatus: 200,
        assertions: [],
      },
    });
    expect(singleGraphql).toContain("variables: true");

    const emptyStringLiteral = generateSpecSource({
      name: "Empty",
      test: {
        type: "api",
        title: "Empty",
        method: "GET",
        url: "/",
        headers: [],
        body: '""',
        expectedStatus: 200,
        assertions: [],
      },
    });
    expect(emptyStringLiteral).toContain('data: ""');
  });

  it("validates numeric assertions and scenario value requirements", () => {
    const basePayload = {
      suiteId: "p1",
      path: "e2e/Test.spec.ts",
      name: "Test",
      description: null,
      env: {},
    };
    expect(
      blueprintSchema.safeParse({
        ...basePayload,
        test: {
          type: "api",
          method: "GET",
          url: "/",
          headers: [],
          body: null,
          expectedStatus: 200,
          assertions: [{ path: "body.count", op: "gt", value: "abc" }],
        },
      }).success,
    ).toBe(false);
    expect(
      blueprintSchema.safeParse({
        ...basePayload,
        test: {
          type: "ui-scenario",
          steps: [{ action: "expectText", target: "" }],
        },
      }).success,
    ).toBe(false);
    expect(
      blueprintSchema.safeParse({
        ...basePayload,
        test: {
          type: "ui-scenario",
          steps: [{ action: "goto", value: "" }],
        },
      }).success,
    ).toBe(false);
    expect(
      blueprintSchema.safeParse({
        ...basePayload,
        test: {
          type: "api",
          method: "GET",
          url: "/",
          headers: [],
          body: "{not json",
          expectedStatus: 200,
          assertions: [],
        },
      }).success,
    ).toBe(false);
    const badCount = blueprintSchema.safeParse({
      ...basePayload,
      test: {
        type: "ui-scenario",
        steps: [
          {
            action: "expectCount",
            strategy: "css",
            target: ".row",
            value: "abc",
          },
        ],
      },
    });
    expect(badCount.success).toBe(false);
    if (!badCount.success) {
      expect(JSON.stringify(badCount.error.issues)).toContain(
        "Expect count needs a number",
      );
    }
  });
});

describe("observability coverage", () => {
  it("logs successes, HTTP exceptions, unhandled errors and generated ids", async () => {
    const app = new Hono<AppBindings>();
    app.use("*", requestId());
    app.use("*", requestLogger());
    app.get("/ok", (c) => c.text("ok"));
    app.get("/warn", (c) => c.text("missing", 404));
    app.get("/fail", (c) => c.text("bad", 500));
    app.get("/http", () => {
      throw new HTTPException(418, { message: "teapot" });
    });
    app.get("/string", () => Promise.reject(rawRejection("a string")) as unknown as Response);

    const ok = await app.request("/ok", {
      headers: { "x-request-id": "x".repeat(201) },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("x-request-id")).not.toBe("x".repeat(201));

    const short = await app.request("/ok", {
      headers: { "x-request-id": "short-id" },
    });
    expect(short.headers.get("x-request-id")).toBe("short-id");
    expect((await app.request("/warn")).status).toBe(404);
    expect((await app.request("/fail")).status).toBe(500);
    const http = await app.request("/http");
    expect(http.status).toBe(418);
    expect(await rejectionOf(app.request("/string"))).toBe("a string");

    const logger = requestLogger();
    const fakeContext = {
      req: { method: "GET", url: "http://example.test/path" },
      get: () => undefined,
      res: { status: 200 },
      header: () => undefined,
    } as never;
    const httpLoggerError = await rejectionOf(
      Promise.resolve(
        logger(fakeContext, async () => {
          throw new HTTPException(503, { message: "down" });
        }),
      ),
    );
    expect(httpLoggerError).toBeInstanceOf(HTTPException);
    const plainLoggerError = await rejectionOf(
      Promise.resolve(
        logger(fakeContext, async () => {
          throw new Error("boom");
        }),
      ),
    );
    expect(plainLoggerError).toBeInstanceOf(Error);
  });
});

describe("temp cleanup marker", () => {
  afterAll(() => {});
  beforeAll(() => {});
});
