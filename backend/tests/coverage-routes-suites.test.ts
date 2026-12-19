import { describe, expect, it, mock } from "bun:test";

import { suiteRoutes } from "../src/routes/suites";
import type { Run, Spec, Suite } from "../src/lib/suite-model";
import {
  authHeaders,
  coverageUser,
  jsonHeaders,
  mountRoutes,
  tokenFor,
} from "./coverage-route-helpers";

describe("suite route coverage", () => {
  const suite: Suite = {
    id: "suite_1",
    key: "demo",
    name: "Demo",
    baseUrl: "https://demo.example.com",
    baseUrlByEnvironment: {},
    env: { tenant: "t1" },
    envByEnvironment: {},
    browser: "chromium",
    specPattern: "e2e/**/*.spec.ts",
    description: null,
    metadata: {},
    specCount: 1,
    createdAt: null,
    updatedAt: null,
  };
  const spec: Spec = {
    id: "spec_1",
    suiteId: "suite_1",
    suiteKey: "demo",
    path: "e2e/ReserveStock.spec.ts",
    name: "Reserve Stock",
    description: null,
    stage: "green",
    sizeBytes: 10,
    checksum: "abc",
    lastStatus: null,
    lastRunAt: null,
    createdAt: null,
    updatedAt: null,
    content: "// reserve stock",
    env: {},
    envByEnvironment: {},
    metadata: {},
    versions: [],
    createdBy: null,
    updatedBy: null,
  };
  const specVersion = {
    id: "version_1",
    version: 1,
    checksum: "abc",
    sizeBytes: 10,
    createdBy: "user-1",
    createdAt: null,
  };
  const run: Run = {
    id: "run_1",
    specId: "spec_1",
    specName: "Reserve Stock",
    specPath: "e2e/ReserveStock.spec.ts",
    suiteId: "suite_1",
    suiteKey: "demo",
    status: "failed",
    stage: "green",
    expectation: "unmet",
    environment: "dev",
    browser: "chromium",
    totalTests: 1,
    passedTests: 0,
    failedTests: 1,
    pendingTests: 0,
    durationMs: 10,
    failedTestName: "reserves",
    triggeredBy: "user-1",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:01.000Z",
    createdAt: "2026-01-01T00:00:01.000Z",
    specVersion: 1,
    playwrightVersion: "1.50.1",
    evidenceDigest: null,
    evidenceSignature: null,
    evidenceKeyId: null,
    evidenceFrozenAt: null,
    baseUrl: "https://demo.example.com",
    env: { tenant: "t1" },
    exitCode: 1,
    error: null,
    output: null,
    metadata: {},
    screenshots: [],
    tests: [],
  };
  const runNoSpec: Run = { ...run, id: "run_nospec", specId: null };

  function makeStore(overrides: Record<string, unknown> = {}) {
    return {
      listSuites: mock(async () => [suite]),
      getSuite: mock(async (id: string) =>
        id === "suite_1" || id === "demo" ? suite : null,
      ),
      createSuite: mock(async (input: Record<string, unknown>) => ({
        ...suite,
        ...input,
        id: "suite_new",
      })),
      replaceSuite: mock(async (id: string, input: Record<string, unknown>) => ({
        ...suite,
        ...input,
        id,
      })),
      deleteSuite: mock(async (id: string) => id === "suite_1"),
      listSpecs: mock(async () => [spec]),
      getSpec: mock(async (id: string) => (id === "spec_1" ? spec : null)),
      getSpecVersion: mock(async (specId: string, version: number) =>
        specId === "spec_1" && version === 1 ? specVersion : null,
      ),
      createSpec: mock(async (input: Record<string, unknown>) => ({
        ...spec,
        ...input,
        id: "spec_new",
      })),
      replaceSpec: mock(async (id: string, input: Record<string, unknown>) => ({
        ...spec,
        ...input,
        id,
      })),
      deleteSpec: mock(async (id: string) => id === "spec_1"),
      getRunTarget: mock(async () => null),
      listRuns: mock(async () => [run]),
      getRun: mock(async (id: string) =>
        id === "run_1" ? run : id === "run_nospec" ? runNoSpec : null,
      ),
      getRunScreenshot: mock(async (runId: string, screenshotId: string) =>
        runId === "run_1" && screenshotId === "shot_1"
          ? {
              contentType: "image/png",
              dataBase64: Buffer.from("pixel-data").toString("base64"),
            }
          : null,
      ),
      getRunTrace: mock(async (runId: string, traceId: string) =>
        runId === "run_1" && traceId === "trace_1"
          ? {
              contentType: "application/zip",
              dataBase64: Buffer.from("trace-data").toString("base64"),
              fileName: 'trace"1\\path.zip',
            }
          : null,
      ),
      recordRun: mock(async () => run),
      createQueuedRun: mock(async () => run),
      updateRunProgress: mock(async () => true),
      deleteRun: mock(async (id: string) => id === "run_1"),
      runHasSignoff: mock(async (id: string) => id === "run_signed"),
      attestEvidence: mock(async () => true),
      getRunScreenshotsData: mock(async () => []),
      getRunTracesData: mock(async () => []),
      applyEvidenceRetention: mock(async () => 0),
      runSummaries: mock(async () => new Map()),
      latestRuns: mock(async () => new Map()),
      syncSpecAssets: mock(async () => undefined),
      setSpecStage: mock(async () => undefined),
      setSpecQuarantine: mock(async () => true),
      ...overrides,
    };
  }

  function makeRunner(overrides: Record<string, unknown> = {}) {
    return {
      runnerKind: "http",
      liveViewUrl: "http://runner/view",
      running: mock(() => false),
      run: mock(async () => run),
      cancel: mock(async () => true),
      ...overrides,
    };
  }

  function makeApp(
    store: ReturnType<typeof makeStore> = makeStore(),
    runner: ReturnType<typeof makeRunner> = makeRunner(),
  ) {
    return mountRoutes(
      suiteRoutes(
        tokenFor(coverageUser),
        store as never,
        runner as never,
        ["admins"],
      ),
    );
  }

  const specPayload = {
    suiteId: "suite_1",
    path: "e2e/newCheckout.spec.ts",
    name: "New Checkout",
    description: null,
    content: "// new checkout",
    env: { tenant: "t1" },
    metadata: { assets: ["asset_1"] },
  };

  it("serves catalog, runner status and suite listing/creation paths", async () => {
    const store = makeStore();
    const app = makeApp(store);

    const catalog = await app.request("/catalog", { headers: authHeaders });
    expect(catalog.status).toBe(200);
    const catalogBody = (await catalog.json()) as {
      statuses: { value: string }[];
      browsers: { value: string }[];
    };
    expect(catalogBody.statuses.map((entry) => entry.value)).toContain("failed");
    expect(catalogBody.browsers.map((entry) => entry.value)).toEqual([
      "chromium",
      "firefox",
      "webkit",
    ]);

    const runnerStatus = await app.request("/runner/status", {
      headers: authHeaders,
    });
    expect(runnerStatus.status).toBe(200);
    expect(await runnerStatus.json()).toEqual({
      runnerConfigured: true,
      runnerKind: "http",
      liveViewUrl: "http://runner/view",
    });

    const suites = await app.request("/suites?search=dem", {
      headers: authHeaders,
    });
    expect(suites.status).toBe(200);
    expect(await suites.json()).toMatchObject({ suites: [suite] });
    expect(store.listSuites).toHaveBeenCalledWith({ search: "dem" });

    const created = await app.request("/suites", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        key: "new-suite",
        name: "New Suite",
        env: { API_TOKEN: "secret" },
        browser: "firefox",
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      id: string;
      env: Record<string, string>;
    };
    expect(createdBody.id).toBe("suite_new");
    expect(createdBody.env.API_TOKEN).toBe("[REDACTED]");

    const invalid = await app.request("/suites", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ key: "--", name: "" }),
    });
    expect(invalid.status).toBe(422);

    const duplicateApp = makeApp(
      makeStore({
        createSuite: mock(async () => {
          throw Object.assign(new Error("duplicate"), { code: "23505" });
        }),
      }),
    );
    const duplicate = await duplicateApp.request("/suites", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ key: "demo", name: "Duplicate" }),
    });
    expect(duplicate.status).toBe(409);
  });

  it("gets, updates and deletes suites", async () => {
    const store = makeStore();
    const app = makeApp(store);

    const found = await app.request("/suites/suite_1", { headers: authHeaders });
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({
      suite: { id: "suite_1" },
      specs: [{ id: "spec_1" }],
    });

    const missing = await app.request("/suites/missing", { headers: authHeaders });
    expect(missing.status).toBe(404);

    const missingUpdate = await app.request("/suites/missing", {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Nope" }),
    });
    expect(missingUpdate.status).toBe(404);

    const updated = await app.request("/suites/suite_1", {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify({
        key: "demo-updated",
        name: "Updated Suite",
        baseUrl: null,
        baseUrlByEnvironment: { prod: "https://prod.example.com" },
        env: { tenant: "t2" },
        envByEnvironment: { prod: { tenant: "prod" } },
        browser: null,
        specPattern: "e2e/**/*.spec.ts",
        description: "Updated",
        metadata: { owner: "qa" },
      }),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      id: "suite_1",
      key: "demo-updated",
      name: "Updated Suite",
      description: "Updated",
    });

    const partialUpdate = await app.request("/suites/suite_1", {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Only Name" }),
    });
    expect(partialUpdate.status).toBe(200);

    const duplicateApp = makeApp(
      makeStore({
        replaceSuite: mock(async () => {
          throw Object.assign(new Error("duplicate"), { code: "23505" });
        }),
      }),
    );
    const duplicate = await duplicateApp.request("/suites/suite_1", {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify({ key: "taken" }),
    });
    expect(duplicate.status).toBe(409);

    const deleted = await app.request("/suites/suite_1", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });

    const deleteMissing = await app.request("/suites/missing", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleteMissing.status).toBe(404);
  });

  it("lists specs with all filters and resolves suite references", async () => {
    const store = makeStore();
    const app = makeApp(store);

    const filtered = await app.request(
      "/specs?suite=demo&search=stock&status=failed&window=5&quarantined=true",
      { headers: authHeaders },
    );
    expect(filtered.status).toBe(200);
    expect(await filtered.json()).toMatchObject({ specs: [spec] });
    expect(store.listSpecs).toHaveBeenLastCalledWith({
      suiteId: "suite_1",
      search: "stock",
      status: "failed",
      flakeWindow: 5,
      quarantined: true,
    });

    await app.request(
      "/specs?suite=unknown&flakeWindow=10&quarantined=0",
      { headers: authHeaders },
    );
    expect(store.listSpecs).toHaveBeenLastCalledWith(
      expect.objectContaining({
        suiteId: "unknown",
        flakeWindow: 10,
        quarantined: false,
      }),
    );

    await app.request("/specs?n=4&quarantined=maybe", { headers: authHeaders });
    expect(store.listSpecs).toHaveBeenLastCalledWith(
      expect.objectContaining({
        suiteId: null,
        flakeWindow: 4,
        quarantined: null,
      }),
    );

    await app.request("/specs?window=bad&quarantined=1", { headers: authHeaders });
    expect(store.listSpecs).toHaveBeenLastCalledWith(
      expect.objectContaining({ flakeWindow: null, quarantined: true }),
    );

    await app.request("/specs", { headers: authHeaders });
    expect(store.listSpecs).toHaveBeenLastCalledWith(
      expect.objectContaining({
        suiteId: null,
        flakeWindow: null,
        quarantined: null,
      }),
    );
  });

  it("creates, gets and deletes specs with validation and duplicate handling", async () => {
    const store = makeStore();
    const app = makeApp(store);

    const created = await app.request("/specs", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(specPayload),
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "spec_new" });
    expect(store.syncSpecAssets).toHaveBeenCalledWith("spec_new", ["asset_1"]);

    const invalid = await app.request("/specs", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ ...specPayload, path: "../bad.spec.ts" }),
    });
    expect(invalid.status).toBe(422);

    const missingSuite = await app.request("/specs", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ ...specPayload, suiteId: "missing" }),
    });
    expect(missingSuite.status).toBe(422);

    const duplicateApp = makeApp(
      makeStore({
        createSpec: mock(async () => {
          throw Object.assign(new Error("duplicate"), { code: "23505" });
        }),
      }),
    );
    const duplicate = await duplicateApp.request("/specs", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(specPayload),
    });
    expect(duplicate.status).toBe(409);

    const found = await app.request("/specs/spec_1", { headers: authHeaders });
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({ id: "spec_1" });

    const missing = await app.request("/specs/missing", { headers: authHeaders });
    expect(missing.status).toBe(404);

    const deleted = await app.request("/specs/spec_1", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });

    const deleteMissing = await app.request("/specs/missing", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleteMissing.status).toBe(404);
  });

  it("creates blueprint specs, validates env references and maps duplicates", async () => {
    const store = makeStore();
    const app = makeApp(store);

    const missingSuite = await app.request("/specs/blueprint", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        suiteId: "missing",
        name: "Missing Suite",
        description: null,
        test: { type: "api", method: "GET", url: "https://example.test" },
      }),
    });
    expect(missingSuite.status).toBe(422);

    const missingEnv = await app.request("/specs/blueprint", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        suiteId: "suite_1",
        name: "Missing Env",
        description: null,
        test: { type: "api", method: "GET", url: "$MISSING_URL/path" },
      }),
    });
    expect(missingEnv.status).toBe(422);
    const missingEnvBody = (await missingEnv.json()) as { message: string };
    expect(missingEnvBody.message).toContain("$MISSING_URL");

    const apiBlueprint = await app.request("/specs/blueprint", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        suiteId: "suite_1",
        name: "API Check",
        description: "API blueprint",
        test: {
          type: "api",
          method: "GET",
          url: "https://example.test/api",
          headers: [],
          assertions: [],
        },
      }),
    });
    expect(apiBlueprint.status).toBe(201);
    expect(await apiBlueprint.json()).toMatchObject({ id: "spec_new" });

    const uiBlueprint = await app.request("/specs/blueprint", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        suiteId: "suite_1",
        name: "Upload Flow",
        description: null,
        test: {
          type: "ui-scenario",
          steps: [
            {
              action: "uploadFile",
              strategy: "label",
              target: "Receipt",
              value: "",
              present: true,
              assetId: "asset_9",
            },
          ],
        },
      }),
    });
    expect(uiBlueprint.status).toBe(201);
    expect(store.syncSpecAssets).toHaveBeenCalledWith("spec_new", ["asset_9"]);
    const uiInput = store.createSpec.mock.calls.at(-1)?.[0] as {
      metadata?: { builder?: string; assets?: string[] };
    };
    expect(uiInput.metadata?.builder).toBe("ui-scenario");
    expect(uiInput.metadata?.assets).toEqual(["asset_9"]);

    const envByEnvironmentApp = makeApp(
      makeStore({
        getSuite: mock(async () => ({
          ...suite,
          envByEnvironment: { prod: { PROD_URL: "https://prod.example.com" } },
        })),
      }),
    );
    const envByEnvironmentBlueprint = await envByEnvironmentApp.request(
      "/specs/blueprint",
      {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({
          suiteId: "suite_1",
          name: "Prod API Check",
          description: null,
          test: { type: "api", method: "GET", url: "$PROD_URL/api" },
        }),
      },
    );
    expect(envByEnvironmentBlueprint.status).toBe(201);

    const duplicateApp = makeApp(
      makeStore({
        createSpec: mock(async () => {
          throw Object.assign(new Error("duplicate"), { code: "23505" });
        }),
      }),
    );
    const duplicate = await duplicateApp.request("/specs/blueprint", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        suiteId: "suite_1",
        name: "API Check",
        description: null,
        test: { type: "api", method: "GET", url: "https://example.test/api" },
      }),
    });
    expect(duplicate.status).toBe(409);
  });

  it("patches specs, handles quarantine changes and duplicate paths", async () => {
    const store = makeStore();
    const app = makeApp(store);

    const missing = await app.request("/specs/missing", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Nope" }),
    });
    expect(missing.status).toBe(404);

    const patched = await app.request("/specs/spec_1", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({
        name: "Updated Spec",
        description: "Updated",
        stage: "red",
        content: "// updated",
        env: { tenant: "t2" },
        metadata: { assets: ["asset_2"] },
        quarantined: true,
        quarantineReason: "Flaky",
      }),
    });
    expect(patched.status).toBe(200);
    expect(store.replaceSpec).toHaveBeenCalledWith(
      "spec_1",
      expect.objectContaining({ name: "Updated Spec", stage: "red" }),
      "user-1",
    );
    expect(store.syncSpecAssets).toHaveBeenCalledWith("spec_1", ["asset_2"]);
    expect(store.setSpecQuarantine).toHaveBeenCalledWith(
      "spec_1",
      { quarantined: true, reason: "Flaky" },
      "user-1",
    );

    const quarantineReasonOnly = await app.request("/specs/spec_1", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ quarantineReason: "Still flaky" }),
    });
    expect(quarantineReasonOnly.status).toBe(200);

    const suiteChange = await app.request("/specs/spec_1", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ suiteId: "demo" }),
    });
    expect(suiteChange.status).toBe(200);

    const badSuiteChange = await app.request("/specs/spec_1", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ suiteId: "missing" }),
    });
    expect(badSuiteChange.status).toBe(422);

    const duplicateApp = makeApp(
      makeStore({
        replaceSpec: mock(async () => {
          throw Object.assign(new Error("duplicate"), { code: "23505" });
        }),
      }),
    );
    const duplicate = await duplicateApp.request("/specs/spec_1", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ path: "e2e/duplicate.spec.ts" }),
    });
    expect(duplicate.status).toBe(409);
  });

  it("manages quarantine via patch, post and delete handlers", async () => {
    const store = makeStore();
    const app = makeApp(store);

    const patchQuarantine = await app.request("/specs/spec_1/quarantine", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ quarantined: true, reason: "Broken" }),
    });
    expect(patchQuarantine.status).toBe(200);
    expect(store.setSpecQuarantine).toHaveBeenCalledWith(
      "spec_1",
      { quarantined: true, reason: "Broken" },
      "user-1",
    );

    const postQuarantine = await app.request("/specs/spec_1/quarantine", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        quarantined: false,
        quarantineReason: "Fixed",
      }),
    });
    expect(postQuarantine.status).toBe(200);
    expect(store.setSpecQuarantine).toHaveBeenLastCalledWith(
      "spec_1",
      { quarantined: false, reason: "Fixed" },
      "user-1",
    );

    const missing = await app.request("/specs/missing/quarantine", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ quarantined: true }),
    });
    expect(missing.status).toBe(404);

    const invalid = await app.request("/specs/spec_1/quarantine", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ quarantined: "yes" }),
    });
    expect(invalid.status).toBe(422);

    const notAppliedApp = makeApp(
      makeStore({ setSpecQuarantine: mock(async () => false) }),
    );
    const notApplied = await notAppliedApp.request("/specs/spec_1/quarantine", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ quarantined: true }),
    });
    expect(notApplied.status).toBe(404);

    const deleted = await app.request("/specs/spec_1/quarantine", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleted.status).toBe(200);
    expect(store.setSpecQuarantine).toHaveBeenLastCalledWith(
      "spec_1",
      { quarantined: false, reason: null },
      "user-1",
    );

    const deleteMissing = await app.request("/specs/missing/quarantine", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleteMissing.status).toBe(404);

    const deleteNotAppliedApp = makeApp(
      makeStore({ setSpecQuarantine: mock(async () => false) }),
    );
    const deleteNotApplied = await deleteNotAppliedApp.request(
      "/specs/spec_1/quarantine",
      { method: "DELETE", headers: authHeaders },
    );
    expect(deleteNotApplied.status).toBe(404);
  });

  it("returns flake summaries and validates spec version lookups", async () => {
    const store = makeStore({
      listRuns: mock(async () => [
        run,
        { ...run, id: "run_2", status: "passed" },
        { ...run, id: "run_3", status: "errored" },
      ]),
    });
    const app = makeApp(store);

    const missingFlake = await app.request("/specs/missing/flake", {
      headers: authHeaders,
    });
    expect(missingFlake.status).toBe(404);

    const flake = await app.request("/specs/spec_1/flake?window=2", {
      headers: authHeaders,
    });
    expect(flake.status).toBe(200);
    const flakeBody = (await flake.json()) as {
      specId: string;
      runs: unknown[];
    };
    expect(flakeBody.specId).toBe("spec_1");
    expect(flakeBody.runs).toHaveLength(2);
    expect(store.listRuns).toHaveBeenCalledWith({ specId: "spec_1", limit: 100 });

    const invalidVersion = await app.request("/specs/spec_1/versions/abc", {
      headers: authHeaders,
    });
    expect(invalidVersion.status).toBe(422);

    const zeroVersion = await app.request("/specs/spec_1/versions/0", {
      headers: authHeaders,
    });
    expect(zeroVersion.status).toBe(422);

    const missingVersion = await app.request("/specs/spec_1/versions/2", {
      headers: authHeaders,
    });
    expect(missingVersion.status).toBe(404);

    const foundVersion = await app.request("/specs/spec_1/versions/1", {
      headers: authHeaders,
    });
    expect(foundVersion.status).toBe(200);
    expect(await foundVersion.json()).toEqual(specVersion);
  });

  it("patches UI scenarios and validates scenario type and duplicate paths", async () => {
    const store = makeStore();
    const app = makeApp(store);

    const missing = await app.request("/specs/missing/scenario", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({
        name: "Nope",
        test: { type: "ui-scenario", steps: [] },
      }),
    });
    expect(missing.status).toBe(404);

    const nonUi = await app.request("/specs/spec_1/scenario", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({
        name: "API Only",
        description: null,
        test: { type: "api", method: "GET", url: "https://example.test" },
      }),
    });
    expect(nonUi.status).toBe(422);

    const updated = await app.request("/specs/spec_1/scenario", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({
        name: "Checkout Scenario",
        description: "Scenario edit",
        env: { tenant: "t1" },
        test: {
          type: "ui-scenario",
          steps: [
            {
              action: "uploadFile",
              strategy: "label",
              target: "Receipt",
              value: "",
              present: true,
              assetId: "asset_3",
            },
          ],
        },
      }),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ id: "spec_1" });
    expect(store.syncSpecAssets).toHaveBeenCalledWith("spec_1", ["asset_3"]);

    const updatedNoAssets = await app.request("/specs/spec_1/scenario", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({
        name: "Checkout Scenario",
        description: null,
        test: {
          type: "ui-scenario",
          steps: [
            {
              action: "expectVisible",
              strategy: "testid",
              target: "Body",
              value: "",
              present: true,
            },
          ],
        },
      }),
    });
    expect(updatedNoAssets.status).toBe(200);

    const duplicateApp = makeApp(
      makeStore({
        replaceSpec: mock(async () => {
          throw Object.assign(new Error("duplicate"), { code: "23505" });
        }),
      }),
    );
    const duplicate = await duplicateApp.request("/specs/spec_1/scenario", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({
        name: "Checkout Scenario",
        description: null,
        test: {
          type: "ui-scenario",
          steps: [
            {
              action: "expectVisible",
              strategy: "testid",
              target: "Body",
              value: "",
              present: true,
            },
          ],
        },
      }),
    });
    expect(duplicate.status).toBe(409);
  });

  it("runs and cancels specs with missing-run handling", async () => {
    const runner = makeRunner();
    const app = makeApp(makeStore(), runner);

    const runResult = await app.request("/specs/spec_1/run", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        env: { tenant: "t1" },
        environment: "dev",
        browser: "firefox",
        baseUrl: "https://example.test",
      }),
    });
    expect(runResult.status).toBe(201);
    expect(runResult.headers.get("content-type")).toContain("application/json");
    expect(runner.run).toHaveBeenCalledWith({
      specId: "spec_1",
      env: { tenant: "t1" },
      environment: "dev",
      browser: "firefox",
      baseUrl: "https://example.test",
      triggeredBy: "user-1",
    });

    const emptyBody = await app.request("/specs/spec_1/run", {
      method: "POST",
      headers: authHeaders,
    });
    expect(emptyBody.status).toBe(201);
    expect(runner.run).toHaveBeenLastCalledWith({
      specId: "spec_1",
      env: {},
      environment: undefined,
      browser: null,
      baseUrl: null,
      triggeredBy: "user-1",
    });

    const invalid = await app.request("/specs/spec_1/run", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ env: { BAD: "{{RANDINT:0}}" } }),
    });
    expect(invalid.status).toBe(422);

    const missingApp = makeApp(
      makeStore(),
      makeRunner({ run: mock(async () => null) }),
    );
    const missing = await missingApp.request("/specs/missing/run", {
      method: "POST",
      headers: authHeaders,
    });
    expect(missing.status).toBe(404);

    const cancelApp = makeApp(
      makeStore(),
      makeRunner({ cancel: mock(async () => false) }),
    );
    const cancelled = await cancelApp.request("/specs/spec_1/cancel", {
      method: "POST",
      headers: authHeaders,
    });
    expect(cancelled.status).toBe(200);
    expect(await cancelled.json()).toEqual({ ok: true, cancelled: false });
  });

  it("creates collection runs and lists runs with filters", async () => {
    const store = makeStore();
    const runner = makeRunner();
    const app = makeApp(store, runner);

    const invalid = await app.request("/runs", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ specId: "" }),
    });
    expect(invalid.status).toBe(422);

    const created = await app.request("/runs", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        specId: "spec_1",
        env: { tenant: "t1" },
        environment: "dev",
        browser: "chromium",
        baseUrl: "https://example.test",
      }),
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "run_1" });
    expect(runner.run).toHaveBeenCalledWith({
      specId: "spec_1",
      env: { tenant: "t1" },
      environment: "dev",
      browser: "chromium",
      baseUrl: "https://example.test",
      triggeredBy: "user-1",
    });

    const missingApp = makeApp(makeStore(), makeRunner({ run: mock(async () => null) }));
    const missing = await missingApp.request("/runs", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ specId: "missing" }),
    });
    expect(missing.status).toBe(422);

    const listed = await app.request(
      "/runs?spec=spec_1&suite=demo&status=failed&limit=5",
      { headers: authHeaders },
    );
    expect(listed.status).toBe(200);
    const listedBody = (await listed.json()) as {
      runs: unknown[];
      summary: { total: number };
    };
    expect(listedBody.runs).toHaveLength(1);
    expect(listedBody.summary.total).toBe(1);
    expect(store.listRuns).toHaveBeenLastCalledWith({
      specId: "spec_1",
      suiteId: "suite_1",
      status: "failed",
      limit: 5,
    });

    await app.request("/runs?suite=unknown", { headers: authHeaders });
    expect(store.listRuns).toHaveBeenLastCalledWith({
      specId: null,
      suiteId: "unknown",
      status: null,
      limit: null,
    });
  });

  it("gets runs and serves screenshots and traces", async () => {
    const store = makeStore();
    const runner = makeRunner();
    const app = makeApp(store, runner);

    const found = await app.request("/runs/run_1", { headers: authHeaders });
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({ id: "run_1" });

    const missing = await app.request("/runs/missing", { headers: authHeaders });
    expect(missing.status).toBe(404);

    const screenshot = await app.request("/runs/run_1/screenshots/shot_1", {
      headers: authHeaders,
    });
    expect(screenshot.status).toBe(200);
    expect(screenshot.headers.get("content-type")).toBe("image/png");
    expect(screenshot.headers.get("content-length")).toBe(
      String(Buffer.byteLength("pixel-data")),
    );
    expect(screenshot.headers.get("cache-control")).toBe("private, max-age=3600");
    expect(await screenshot.text()).toBe("pixel-data");

    const missingScreenshot = await app.request("/runs/run_1/screenshots/missing", {
      headers: authHeaders,
    });
    expect(missingScreenshot.status).toBe(404);

    const trace = await app.request("/runs/run_1/traces/trace_1", {
      headers: authHeaders,
    });
    expect(trace.status).toBe(200);
    expect(trace.headers.get("content-type")).toBe("application/zip");
    expect(trace.headers.get("content-disposition")).toBe(
      'inline; filename="trace_1_path.zip"',
    );
    expect(trace.headers.get("cache-control")).toBe("private, max-age=3600");
    expect(await trace.text()).toBe("trace-data");

    const missingTrace = await app.request("/runs/run_1/traces/missing", {
      headers: authHeaders,
    });
    expect(missingTrace.status).toBe(404);
  });

  it("deletes runs with sign-off, missing and success outcomes", async () => {
    const store = makeStore();
    const app = makeApp(store);

    const signed = await app.request("/runs/run_signed", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(signed.status).toBe(409);

    const missing = await app.request("/runs/missing", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(missing.status).toBe(404);

    const deleted = await app.request("/runs/run_1", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });
  });
});
