import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDatabase, migrate, type Database } from "../src/db/client";
import { createSecretService } from "../src/lib/secret-env";
import { insertSignoff } from "../src/lib/signoff-store";
import type {
  CapturedScreenshot,
  CapturedTrace,
  SpecInput,
  SuiteInput,
  Run,
  RunStatus,
} from "../src/lib/suite-model";
import {
  applyEvidenceRetention,
  createSuiteStore,
  isUniqueViolation,
  latestRunPerSpec,
  runSummariesForSpecs,
  type RunTarget,
  type SuiteStore,
} from "../src/lib/suite-store";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DATABASE_URL)("suite store coverage", () => {
  let db: Database;
  let store: SuiteStore;
  let shotDir = "";
  let seq = 0;

  function tag(prefix: string): string {
    seq += 1;
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}-${seq}`;
  }

  async function makeSuite(overrides: Partial<SuiteInput> = {}) {
    const name = tag("suite");
    return store.createSuite(
      {
        key: name,
        name: `Suite ${name}`,
        baseUrl: "https://demo.example.com",
        baseUrlByEnvironment: { staging: "https://staging.example.com" },
        env: { tenant_id: "t1", API_TOKEN: "suite-secret" },
        envByEnvironment: { staging: { API_TOKEN: "staging-secret" } },
        browser: "chromium",
        specPattern: "e2e/**/*.spec.ts",
        description: "suite description",
        metadata: { tag: "v1" },
        ...overrides,
      },
      "tester",
    );
  }

  async function makeSpec(suiteId: string, overrides: Partial<SpecInput> = {}) {
    const name = tag("spec");
    return store.createSpec(
      {
        suiteId,
        path: `e2e/${name}.spec.ts`,
        name: `Spec ${name}`,
        description: "spec description",
        content: `test("${name}", () => {})`,
        env: { tenant_id: "t1", API_TOKEN: "spec-secret" },
        envByEnvironment: { staging: { API_TOKEN: "spec-staging" } },
        metadata: { owner: "qa" },
        stage: "green",
        ...overrides,
      },
      "tester",
    );
  }

  async function targetFor(specId: string): Promise<RunTarget> {
    const target = await store.getRunTarget(specId);
    if (!target) throw new Error(`missing target for ${specId}`);
    return target;
  }

  async function recordSimpleRun(
    target: RunTarget,
    overrides: {
      status?: RunStatus;
      startedAt?: string;
      finishedAt?: string;
      screenshots?: readonly CapturedScreenshot[];
      traces?: readonly CapturedTrace[];
    } = {},
  ): Promise<Run> {
    const now = new Date().toISOString();
    return store.recordRun({
      target,
      environment: "dev",
      triggeredBy: "tester",
      startedAt: overrides.startedAt ?? now,
      finishedAt: overrides.finishedAt ?? now,
      result: {
        status: overrides.status ?? "passed",
        exitCode: overrides.status === "failed" ? 1 : 0,
        durationMs: 2,
        browser: "chromium",
        baseUrl: null,
        env: {},
        error: null,
        output: null,
        metadata: {},
        ...(overrides.screenshots ? { screenshots: overrides.screenshots } : {}),
        ...(overrides.traces ? { traces: overrides.traces } : {}),
        tests: [],
      },
    });
  }

  beforeAll(async () => {
    shotDir = await mkdtemp(join(tmpdir(), "nyawit-suite-cov-"));
    db = createDatabase({
      url: TEST_DATABASE_URL!,
      maxConnections: 4,
      connectionTimeoutSeconds: 10,
    });
    await migrate(db);
    const secrets = createSecretService({
      provider: "local",
      keyId: "suite-coverage",
      masterKey: "22".repeat(32),
    });
    store = createSuiteStore(db, {
      screenshotsConfig: { dir: shotDir },
      secrets,
    });
  });

  afterAll(async () => {
    await db.close({ timeout: 5 });
    await rm(shotDir, { recursive: true, force: true });
  });

  it("resolves all screenshot configuration branches", () => {
    expect(createSuiteStore(db)).toBeDefined();
    expect(
      createSuiteStore(db, {
        screenshotsConfig: { dir: shotDir },
        screenshotsDir: "/unused",
        dir: "/unused",
      }),
    ).toBeDefined();
    expect(createSuiteStore(db, { screenshotsDir: shotDir })).toBeDefined();
    expect(createSuiteStore(db, { dir: shotDir })).toBeDefined();
    expect(createSuiteStore(db, { dir: "" })).toBeDefined();
    expect(createSuiteStore(db, {})).toBeDefined();
  });

  it("covers suite CRUD, listing, search, delete and unique violation detection", async () => {
    const suite = await makeSuite();
    expect((await store.getSuite(suite.id))?.key).toBe(suite.key);
    expect((await store.getSuite(suite.key.toUpperCase()))?.id).toBe(suite.id);
    expect(await store.getSuite(tag("missing"))).toBeNull();
    expect((await store.listSuites()).some((entry) => entry.id === suite.id)).toBe(true);
    expect(
      (await store.listSuites({ search: suite.key })).some(
        (entry) => entry.id === suite.id,
      ),
    ).toBe(true);
    expect(
      (await store.listSuites({ search: suite.name })).some(
        (entry) => entry.id === suite.id,
      ),
    ).toBe(true);
    expect(
      (await store.listSuites({ search: "   " })).some((entry) => entry.id === suite.id),
    ).toBe(true);
    expect(await store.listSuites({ search: tag("no-match") })).toHaveLength(0);

    const replacement: SuiteInput = {
      key: tag("suite-replaced"),
      name: "Replaced Suite",
      baseUrl: "https://replaced.example.com",
      baseUrlByEnvironment: { prod: "https://prod.example.com" },
      env: { tenant_id: "t2", API_TOKEN: suite.env.API_TOKEN! },
      envByEnvironment: { prod: { API_TOKEN: "[REDACTED]" } },
      browser: "firefox",
      specPattern: "e2e/**/*.spec.ts",
      description: "replaced",
      metadata: { tag: "v2" },
    };
    const replaced = await store.replaceSuite(suite.id, replacement, "editor");
    expect(replaced).toMatchObject({
      key: replacement.key,
      name: "Replaced Suite",
      baseUrl: "https://replaced.example.com",
      browser: "firefox",
      metadata: { tag: "v2" },
    });
    expect(replaced?.env.API_TOKEN).toBe("[REDACTED]");
    expect(await store.replaceSuite(tag("missing-suite"), replacement, "editor")).toBeNull();
    const replacedTarget = await targetFor((await makeSpec(suite.id)).id);
    expect(replacedTarget.suiteEnv.API_TOKEN).toBe("suite-secret");
    expect(replacedTarget.suiteEnvByEnvironment.prod?.API_TOKEN).toBe("[REDACTED]");

    const toDelete = await makeSuite();
    const keysBefore = await db<{ node_id: string }[]>`
      SELECT node_id FROM secret_keys WHERE scope = 'suite' AND scope_id = ${toDelete.id}
    `;
    expect(keysBefore).toHaveLength(1);
    expect(await store.deleteSuite(toDelete.id)).toBe(true);
    expect(await store.getSuite(toDelete.id)).toBeNull();
    const keysAfter = await db<{ node_id: string }[]>`
      SELECT node_id FROM secret_keys WHERE scope = 'suite' AND scope_id = ${toDelete.id}
    `;
    expect(keysAfter).toHaveLength(0);
    expect(await store.deleteSuite(toDelete.id)).toBe(false);

    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation("boom")).toBe(false);
    expect(isUniqueViolation({})).toBe(false);
    expect(isUniqueViolation({ code: "23505" })).toBe(true);
    expect(isUniqueViolation({ errno: "23505" })).toBe(true);
    expect(isUniqueViolation({ sqlState: "23505" })).toBe(true);
  });

  it("covers spec lifecycle, versions, stage, quarantine, filters and assets", async () => {
    const suite = await makeSuite();
    const spec = await makeSpec(suite.id);
    const initial = await store.getSpec(spec.id);
    expect(initial?.versions).toHaveLength(1);
    expect(initial?.versions[0]?.version).toBe(1);
    expect(initial?.env.API_TOKEN).toBe("[REDACTED]");
    expect(initial?.envByEnvironment.staging?.API_TOKEN).toBe("[REDACTED]");
    expect(await store.getSpec(tag("missing-spec"))).toBeNull();
    expect((await store.getSpecVersion(spec.id, 1))?.content).toBe(initial!.content);
    expect(await store.getSpecVersion(spec.id, 99)).toBeNull();
    expect(await store.getSpecVersion(tag("missing-spec"), 1)).toBeNull();

    const base: SpecInput = {
      suiteId: suite.id,
      path: spec.path,
      name: spec.name,
      description: spec.description,
      content: spec.content,
      env: spec.env,
      envByEnvironment: spec.envByEnvironment,
      metadata: spec.metadata,
    };
    const renamed = await store.replaceSpec(
      spec.id,
      { ...base, name: "Renamed", env: {}, envByEnvironment: {} },
      "editor",
    );
    expect(renamed?.name).toBe("Renamed");
    expect(renamed?.versions).toHaveLength(1);
    const edited = await store.replaceSpec(
      spec.id,
      { ...base, name: "Renamed", content: `${initial!.content}\n// edited` },
      "editor",
    );
    expect(edited?.versions).toHaveLength(2);
    expect(edited?.versions[0]?.version).toBe(2);
    expect((await store.getSpecVersion(spec.id, 2))?.content).toContain("// edited");
    expect(
      await store.replaceSpec(
        tag("missing-spec"),
        { ...base, content: "test()" },
        "editor",
      ),
    ).toBeNull();

    expect(await store.setSpecStage(spec.id, "red", "editor")).toBe(true);
    expect((await store.getSpec(spec.id))?.stage).toBe("red");
    expect(await store.setSpecStage(tag("missing-spec"), "green", "editor")).toBe(false);

    expect(
      await store.setSpecQuarantine(
        spec.id,
        { quarantined: true, reason: "  flaky  " },
        "qa",
      ),
    ).toBe(true);
    let quarantined = await store.getSpec(spec.id);
    expect(quarantined).toMatchObject({
      quarantined: true,
      quarantineReason: "flaky",
      quarantinedBy: "qa",
    });
    expect(quarantined?.quarantinedAt).not.toBeNull();

    await store.setSpecQuarantine(spec.id, { quarantined: true, reason: "   " }, "qa2");
    quarantined = await store.getSpec(spec.id);
    expect(quarantined?.quarantineReason).toBeNull();
    expect(quarantined?.quarantinedBy).toBe("qa2");

    await store.setSpecQuarantine(
      spec.id,
      { quarantined: false, reason: "ignored" },
      "qa3",
    );
    quarantined = await store.getSpec(spec.id);
    expect(quarantined).toMatchObject({
      quarantined: false,
      quarantineReason: null,
      quarantinedBy: null,
      quarantinedAt: null,
    });
    expect(
      await store.setSpecQuarantine(tag("missing-spec"), { quarantined: true }, "qa"),
    ).toBe(false);

    const other = await makeSpec(suite.id);
    await store.setSpecQuarantine(
      other.id,
      { quarantined: true, reason: "hold" },
      "qa",
    );
    const otherTarget = await targetFor(other.id);
    await recordSimpleRun(otherTarget, { status: "passed" });

    expect((await store.listSpecs()).some((entry) => entry.id === spec.id)).toBe(true);
    expect(
      (await store.listSpecs({ suiteId: suite.id })).some((entry) => entry.id === spec.id),
    ).toBe(true);
    const currentSpec = await store.getSpec(spec.id);
    expect(
      (await store.listSpecs({ suiteId: suite.id, search: currentSpec!.name })).some(
        (entry) => entry.id === spec.id,
      ),
    ).toBe(true);
    expect(
      (await store.listSpecs({ suiteId: suite.id, status: "passed" })).map(
        (entry) => entry.id,
      ),
    ).toEqual([other.id]);
    expect(
      (await store.listSpecs({ suiteId: suite.id, quarantined: true })).map(
        (entry) => entry.id,
      ),
    ).toEqual([other.id]);
    const notQuarantined = await store.listSpecs({
      suiteId: suite.id,
      quarantined: false,
    });
    expect(notQuarantined.some((entry) => entry.id === spec.id)).toBe(true);
    expect(notQuarantined.some((entry) => entry.id === other.id)).toBe(false);
    const flaked = await store.listSpecs({
      suiteId: suite.id,
      flakeWindow: 5,
    });
    expect(flaked.every((entry) => entry.flakeWindow === 5)).toBe(true);

    const assetId = `asset_${crypto.randomUUID()}`;
    await db`
      INSERT INTO assets (node_id, name, file_name, content_type, byte_size, sha256, storage_path, created_by)
      VALUES (${assetId}, 'Asset', 'asset.txt', 'text/plain', 1, 'sha', 'path', 'tester')
    `;
    await store.syncSpecAssets(spec.id, [
      assetId,
      "",
      "   ",
      assetId,
      tag("missing-asset"),
    ]);
    expect((await targetFor(spec.id)).assetIds).toContain(assetId);
    expect(await store.getRunTarget(tag("missing-spec"))).toBeNull();

    const toDelete = await makeSpec(suite.id);
    expect(await store.deleteSpec(toDelete.id)).toBe(true);
    expect(await store.getSpec(toDelete.id)).toBeNull();
    expect(await store.deleteSpec(tag("missing-spec"))).toBe(false);
  });

  it("covers recording evidence, reading screenshots/traces and queued run updates", async () => {
    const suite = await makeSuite();
    const spec = await makeSpec(suite.id);
    const target = await targetFor(spec.id);
    const startedAt = "2026-01-01T00:00:00.000Z";
    const finishedAt = "2026-01-01T00:00:01.000Z";

    const rich = await store.recordRun({
      target,
      environment: "staging",
      triggeredBy: "tester",
      startedAt,
      finishedAt,
      playwrightVersion: "1.60.0",
      result: {
        status: "failed",
        exitCode: 1,
        durationMs: 1234,
        browser: null,
        baseUrl: null,
        env: { tenant_id: "t1", API_TOKEN: "run-secret" },
        error: "boom\u0000",
        output: "out\u0000",
        metadata: { note: "a\u0000b" },
        screenshots: [
          {
            phase: "before",
            command: "open",
            titlePath: ["Suite", "passes"],
            contentType: "image/png",
            width: 10,
            height: 20,
            byteSize: 4,
            dataBase64: "cGFzcw==",
            capturedAt: "2026-01-01T00:00:02.000Z",
          },
          {
            phase: "after",
            command: null,
            titlePath: ["passes"],
            contentType: "image/png",
            width: 10,
            height: 20,
            byteSize: 0,
            dataBase64: "cGFzc2Vz",
            capturedAt: null,
          },
          {
            phase: "step",
            command: null,
            titlePath: [],
            contentType: "image/png",
            width: null,
            height: null,
            byteSize: 0,
            dataBase64: "ZGF0YQ==",
            capturedAt: null,
          },
          {
            phase: "failure",
            command: null,
            titlePath: ["Suite", "fails"],
            contentType: "image/png",
            width: 10,
            height: 20,
            byteSize: 5,
            dataBase64: "ZmFpbA==",
            capturedAt: "2026-01-01T00:00:03.000Z",
          },
        ],
        traces: [
          {
            title: null,
            titlePath: ["Suite", "passes"],
            fileName: "trace1.zip",
            contentType: "application/zip",
            byteSize: 5,
            dataBase64: "dHJhY2Ux",
            capturedAt: "2026-01-01T00:00:04.000Z",
          },
          {
            title: null,
            titlePath: ["fails"],
            fileName: "trace2.zip",
            contentType: "application/zip",
            byteSize: 5,
            dataBase64: "dHJhY2Uy",
            capturedAt: null,
          },
          {
            title: "Standalone",
            titlePath: [],
            fileName: "trace3.zip",
            contentType: "application/zip",
            byteSize: 5,
            dataBase64: "dHJhY2Uz",
            capturedAt: null,
          },
          {
            title: null,
            titlePath: [],
            fileName: "trace4.zip",
            contentType: "application/zip",
            byteSize: 5,
            dataBase64: "dHJhY2U0",
            capturedAt: null,
          },
          {
            title: "Bad",
            titlePath: [],
            fileName: "trace5.zip",
            contentType: "application/zip",
            byteSize: 5,
            dataBase64: {} as unknown as string,
            capturedAt: null,
          },
        ],
        tests: [
          {
            title: "passes",
            fullTitle: "Suite › passes",
            state: "passed",
            durationMs: 10,
            errorMessage: null,
            errorStack: null,
            requests: [],
            console: [
              {
                kind: "console",
                level: "error",
                text: "boom\u0000",
                location: null,
                stack: null,
                at: null,
              },
            ],
          },
          {
            title: "fails",
            fullTitle: "Suite › fails",
            state: "failed",
            durationMs: 20,
            errorMessage: "bad",
            errorStack: "stack",
            requests: [
              {
                method: "POST",
                url: "https://x",
                status: 500,
                durationMs: 5,
                requestHeaders: { authorization: "Bearer secret" },
                responseBody: '{"a":1}',
              },
            ],
          },
        ],
      },
    });

    expect(target.specMetadata).toEqual({ owner: "qa" });
    expect(rich.status).toBe("failed");
    expect(rich.metadata.specSurface).toBe("custom");
    expect(rich.baseUrl).toBe("https://staging.example.com");
    expect(rich.browser).toBe("chromium");
    expect(rich.error).toBe("boom");
    expect(rich.output).toBe("out");
    expect(rich.failedTestName).toBe("fails");
    expect(rich.specVersion).toBe(1);
    expect(rich.playwrightVersion).toBe("1.60.0");
    expect(rich.evidenceDigest).toBeTruthy();
    expect(rich.evidenceFrozenAt).toBeTruthy();
    expect(rich.tests).toHaveLength(2);
    expect(rich.tests[0]!.screenshots).toHaveLength(2);
    expect(rich.tests[1]!.screenshots).toHaveLength(1);
    expect(rich.screenshots).toHaveLength(4);
    expect(rich.screenshots[1]!.byteSize).toBe(6);
    expect(rich.tests[0]!.traces).toHaveLength(1);
    expect(rich.tests[1]!.traces).toHaveLength(1);
    expect(rich.traces).toHaveLength(5);
    expect(rich.traces![0]!.sha256).toBeTruthy();
    expect(rich.traces![4]!.sha256).toBeNull();

    const simple = await store.recordRun({
      target,
      environment: null,
      triggeredBy: null,
      startedAt,
      finishedAt,
      redact: false,
      result: {
        status: "passed",
        exitCode: 0,
        durationMs: 1,
        browser: "firefox",
        baseUrl: "https://explicit.example.com",
        env: { tenant_id: "t1", API_TOKEN: "plain-secret" },
        error: null,
        output: null,
        metadata: {},
        tests: [],
      },
    });
    expect(simple.environment).toBe("dev");
    expect(simple.baseUrl).toBe("https://explicit.example.com");
    expect(simple.browser).toBe("firefox");
    expect(simple.error).toBeNull();
    expect(simple.output).toBeNull();
    expect(simple.env.API_TOKEN).toBe("[REDACTED]");
    expect(simple.tests).toHaveLength(0);

    const traceData = await store.getRunTrace(rich.id, rich.traces![0]!.id);
    expect(traceData).toMatchObject({
      fileName: "trace1.zip",
      contentType: "application/zip",
      dataBase64: "dHJhY2Ux",
    });
    expect(await store.getRunTrace(rich.id, tag("missing-trace"))).toBeNull();

    const firstShot = rich.screenshots[0]!;
    expect(await store.getRunScreenshot(rich.id, firstShot.id)).toEqual({
      contentType: "image/png",
      dataBase64: "cGFzcw==",
    });
    expect(await store.getRunScreenshot(rich.id, tag("missing-shot"))).toBeNull();

    const dataShotId = `shot_${crypto.randomUUID()}`;
    const missingDataId = `shot_${crypto.randomUUID()}`;
    const fallbackDataId = `shot_${crypto.randomUUID()}`;
    const bogusId = `shot_${crypto.randomUUID()}`;
    await db`
      INSERT INTO run_screenshots (
        node_id, run_id, ordinal, phase, title_path, content_type,
        byte_size, data, storage_path
      )
      VALUES
        (${dataShotId}, ${rich.id}, 10, 'step', NULL, 'image/png', 4, 'ZGF0YQ==', NULL),
        (${missingDataId}, ${rich.id}, 11, 'step', '{bad', 'image/png', 0, NULL, 'aa/missing-file'),
        (${fallbackDataId}, ${rich.id}, 12, 'step', NULL, 'image/png', 4, 'ZmFsbA==', 'bb/missing-file'),
        (${bogusId}, ${rich.id}, 13, 'weird', NULL, 'image/png', 0, NULL, NULL)
    `;
    expect(await store.getRunScreenshot(rich.id, dataShotId)).toEqual({
      contentType: "image/png",
      dataBase64: "ZGF0YQ==",
    });
    expect(await store.getRunScreenshot(rich.id, missingDataId)).toBeNull();
    expect(await store.getRunScreenshot(rich.id, fallbackDataId)).toEqual({
      contentType: "image/png",
      dataBase64: "ZmFsbA==",
    });
    expect(await store.getRunScreenshot(rich.id, bogusId)).toBeNull();

    const refreshed = await store.getRun(rich.id);
    expect(refreshed?.screenshots.find((shot) => shot.id === bogusId)).toMatchObject({
      phase: "step",
      titlePath: null,
      sha256: null,
    });
    expect(
      refreshed?.screenshots.find((shot) => shot.id === missingDataId)?.titlePath,
    ).toBeNull();

    const allShots = await store.getRunScreenshotsData(rich.id);
    const shotsById = new Map(allShots.map((shot) => [shot.id, shot]));
    expect(shotsById.get(firstShot.id)?.dataBase64).toBe("cGFzcw==");
    expect(shotsById.get(dataShotId)?.dataBase64).toBe("ZGF0YQ==");
    expect(shotsById.get(dataShotId)?.sha256).toBeNull();
    expect(shotsById.get(missingDataId)?.dataBase64).toBe("");
    expect(shotsById.get(fallbackDataId)?.dataBase64).toBe("");
    expect(shotsById.get(bogusId)?.dataBase64).toBe("");

    const allTraces = await store.getRunTracesData(rich.id);
    expect(allTraces).toHaveLength(5);
    expect(allTraces.find((trace) => trace.fileName === "trace1.zip")?.dataBase64).toBe(
      "dHJhY2Ux",
    );
    expect(allTraces.find((trace) => trace.fileName === "trace5.zip")?.sha256).toBeNull();

    const queued = await store.createQueuedRun({
      target,
      environment: null,
      triggeredBy: "queue-user",
      browser: null,
      env: { tenant_id: "t1", API_TOKEN: "q-secret" },
      baseUrl: null,
      metadata: { queued: true },
    });
    expect(queued.environment).toBe("dev");
    expect((await store.getRun(queued.id))?.baseUrl).toBe("https://demo.example.com");
    expect(queued.browser).toBe("chromium");
    expect(queued.status).toBe("queued");

    const queuedOverride = await store.createQueuedRun({
      target,
      environment: "staging",
      triggeredBy: null,
      browser: "firefox",
      env: {},
      baseUrl: "https://override.example.com",
      metadata: {},
    });
    expect(queuedOverride.environment).toBe("staging");
    expect((await store.getRun(queuedOverride.id))?.baseUrl).toBe(
      "https://override.example.com",
    );
    expect(queuedOverride.browser).toBe("firefox");

    expect(
      await store.updateRunProgress(queued.id, {
        status: "running",
        appendOutput: "first",
        startedAt: "2026-01-02T00:00:00.000Z",
      }),
    ).toBe(true);
    let queuedReloaded = await store.getRun(queued.id);
    expect(queuedReloaded).toMatchObject({
      status: "running",
      output: "first",
      startedAt: "2026-01-02T00:00:00.000Z",
    });
    expect(
      await store.updateRunProgress(queued.id, {
        status: "passed",
        appendOutput: "second\u0000",
        finishedAt: "2026-01-02T00:00:01.000Z",
        error: "bad\u0000",
        exitCode: 0,
        durationMs: 50,
      }),
    ).toBe(true);
    queuedReloaded = await store.getRun(queued.id);
    expect(queuedReloaded).toMatchObject({
      status: "passed",
      output: "firstsecond",
      error: "bad",
      exitCode: 0,
      durationMs: 50,
      finishedAt: "2026-01-02T00:00:01.000Z",
    });
    expect(await store.updateRunProgress(queued.id, {})).toBe(true);
    expect((await store.getRun(queued.id))?.output).toBe("firstsecond");
    expect(
      await store.updateRunProgress(tag("missing-run"), { status: "failed" }),
    ).toBe(false);

    const sharedData = Buffer.from(`shared-${crypto.randomUUID()}`).toString("base64");
    const sharedShot = [
      {
        phase: "before" as const,
        command: null,
        titlePath: [],
        contentType: "image/png",
        width: 1,
        height: 1,
        byteSize: Buffer.from(sharedData, "base64").byteLength,
        dataBase64: sharedData,
        capturedAt: null,
      },
    ];
    const sharedA = await recordSimpleRun(target, { screenshots: sharedShot });
    const sharedB = await recordSimpleRun(target, { screenshots: sharedShot });
    const pathRowsA = await db<{ storage_path: string | null }[]>`
      SELECT storage_path FROM run_screenshots WHERE run_id = ${sharedA.id}
    `;
    const pathRowsB = await db<{ storage_path: string | null }[]>`
      SELECT storage_path FROM run_screenshots WHERE run_id = ${sharedB.id}
    `;
    const sharedPath = pathRowsA[0]!.storage_path!;
    expect(sharedPath).toBe(pathRowsB[0]!.storage_path!);
    const sharedFile = join(shotDir, sharedPath);
    await stat(sharedFile);
    expect(await store.deleteRun(sharedA.id)).toBe(true);
    expect(await store.getRun(sharedA.id)).toBeNull();
    await stat(sharedFile);
    expect(await store.deleteRun(sharedB.id)).toBe(true);
    const sharedRemoved = await stat(sharedFile).then(
      () => false,
      () => true,
    );
    expect(sharedRemoved).toBe(true);
    expect(await store.deleteRun(tag("missing-run"))).toBe(false);

    const signRun = await recordSimpleRun(target);
    expect(await store.runHasSignoff(signRun.id)).toBe(false);
    await insertSignoff(db, {
      targetType: "run",
      targetId: signRun.id,
      decision: "approved",
      reviewerSub: null,
      reviewerName: null,
      reviewerEmail: null,
      comment: null,
      evidenceDigest: signRun.evidenceDigest!,
      policyResult: { passed: true, checks: [] },
      signature: null,
      keyId: null,
      supersedesId: null,
      createdAt: new Date().toISOString(),
    });
    expect(await store.runHasSignoff(signRun.id)).toBe(true);

    const attestRun = await recordSimpleRun(target);
    expect(
      await store.attestEvidence(attestRun.id, { signature: "sig", keyId: "key" }),
    ).toBe(true);
    const attested = await store.getRun(attestRun.id);
    expect(attested?.evidenceSignature).toBe("sig");
    expect(attested?.evidenceKeyId).toBe("key");
    expect(
      await store.attestEvidence(tag("missing-run"), { signature: "sig", keyId: null }),
    ).toBe(false);
  });

  it("applies evidence retention to expired evidence only", async () => {
    const suite = await makeSuite();
    const spec = await makeSpec(suite.id);
    const target = await targetFor(spec.id);
    const oldFinished = new Date(Date.now() - 5 * 86_400_000).toISOString();
    const oldStarted = new Date(Date.now() - 6 * 86_400_000).toISOString();
    const retentionData = Buffer.from(`retention-${crypto.randomUUID()}`).toString("base64");
    const expiredRun = await recordSimpleRun(target, {
      startedAt: oldStarted,
      finishedAt: oldFinished,
      screenshots: [
        {
          phase: "step",
          command: null,
          titlePath: [],
          contentType: "image/png",
          width: 1,
          height: 1,
          byteSize: Buffer.from(retentionData, "base64").byteLength,
          dataBase64: retentionData,
          capturedAt: null,
        },
      ],
      traces: [
        {
          title: null,
          titlePath: [],
          fileName: "trace.zip",
          contentType: "application/zip",
          byteSize: 4,
          dataBase64: "dHJhY2U=",
          capturedAt: null,
        },
      ],
    });
    const storedShotPath = (
      await db<{ storage_path: string | null }[]>`
        SELECT storage_path FROM run_screenshots WHERE run_id = ${expiredRun.id}
      `
    )[0]!.storage_path!;
    const dataShotId = `shot_${crypto.randomUUID()}`;
    await db`
      INSERT INTO run_screenshots (
        node_id, run_id, ordinal, phase, content_type, byte_size, data, storage_path
      )
      VALUES (${dataShotId}, ${expiredRun.id}, 2, 'step', 'image/png', 4, 'ZGF0YQ==', NULL)
    `;

    const signedData = Buffer.from(`signed-${crypto.randomUUID()}`).toString("base64");
    const signedOld = await recordSimpleRun(target, {
      startedAt: oldStarted,
      finishedAt: oldFinished,
      screenshots: [
        {
          phase: "step",
          command: null,
          titlePath: [],
          contentType: "image/png",
          width: 1,
          height: 1,
          byteSize: Buffer.from(signedData, "base64").byteLength,
          dataBase64: signedData,
          capturedAt: null,
        },
      ],
      traces: [
        {
          title: null,
          titlePath: [],
          fileName: "signed-trace.zip",
          contentType: "application/zip",
          byteSize: 3,
          dataBase64: "c2ln",
          capturedAt: null,
        },
      ],
    });
    await insertSignoff(db, {
      targetType: "run",
      targetId: signedOld.id,
      decision: "approved",
      reviewerSub: null,
      reviewerName: null,
      reviewerEmail: null,
      comment: null,
      evidenceDigest: signedOld.evidenceDigest!,
      policyResult: { passed: true, checks: [] },
      signature: null,
      keyId: null,
      supersedesId: null,
      createdAt: new Date().toISOString(),
    });

    expect(await store.applyEvidenceRetention(0)).toEqual({ expired: 0 });
    expect(await store.applyEvidenceRetention(-5)).toEqual({ expired: 0 });
    expect(await applyEvidenceRetention(db, 0, { dir: shotDir })).toEqual({ expired: 0 });

    const sentinel = new Error("rollback-retention");
    let expired = 0;
    let expiredShots: { node_id: string; storage_path: string | null; data: string | null }[] = [];
    let expiredTraceData: string | null = null;
    let signedShotPath: string | null = null;
    let signedTraceData: string | null = null;
    await db
      .begin(async (tx) => {
        await tx`
          UPDATE runs SET retain_until = now() + interval '1 year'
          WHERE node_id NOT IN (${expiredRun.id}, ${signedOld.id})
        `;
        const result = await applyEvidenceRetention(tx, 1, { dir: shotDir });
        expired = result.expired;
        expiredShots = await tx<
          { node_id: string; storage_path: string | null; data: string | null }[]
        >`
          SELECT node_id, storage_path, data
          FROM run_screenshots WHERE run_id = ${expiredRun.id}
        `;
        expiredTraceData = (
          await tx<{ data: string }[]>`
            SELECT data FROM run_traces WHERE run_id = ${expiredRun.id}
          `
        )[0]?.data ?? null;
        signedShotPath = (
          await tx<{ storage_path: string | null }[]>`
            SELECT storage_path FROM run_screenshots WHERE run_id = ${signedOld.id}
          `
        )[0]?.storage_path ?? null;
        signedTraceData = (
          await tx<{ data: string }[]>`
            SELECT data FROM run_traces WHERE run_id = ${signedOld.id}
          `
        )[0]?.data ?? null;
        throw sentinel;
      })
      .catch((error: unknown) => {
        if (error !== sentinel) throw error;
      });

    expect(expired).toBeGreaterThanOrEqual(1);
    expect(expiredShots).toHaveLength(2);
    expect(expiredShots.every((shot) => shot.storage_path === null)).toBe(true);
    expect(expiredShots.every((shot) => shot.data === null)).toBe(true);
    expect(expiredTraceData as string | null).toBe("");
    expect(signedShotPath as string | null).not.toBeNull();
    expect(signedTraceData as string | null).toBe("c2ln");
    const retentionRemoved = await stat(join(shotDir, storedShotPath)).then(
      () => false,
      () => true,
    );
    expect(retentionRemoved).toBe(true);

    let skippedExpired = -1;
    await db
      .begin(async (tx) => {
        await tx`UPDATE runs SET retain_until = now() + interval '1 year' WHERE true`;
        const result = await applyEvidenceRetention(tx, 1, { dir: shotDir });
        skippedExpired = result.expired;
        throw sentinel;
      })
      .catch((error: unknown) => {
        if (error !== sentinel) throw error;
      });
    expect(skippedExpired).toBe(0);
  });

  it("covers run filters, summaries and latest run per spec", async () => {
    const suite = await makeSuite();
    const spec = await makeSpec(suite.id);
    const emptySpec = await makeSpec(suite.id);
    const baseTime = Date.now();
    const statuses: RunStatus[] = [
      "passed",
      "failed",
      "errored",
      "unavailable",
      "cancelled",
      "queued",
      "running",
    ];
    for (const [index, status] of statuses.entries()) {
      const id = `run_${crypto.randomUUID()}`;
      const createdAt = new Date(baseTime + index * 1000).toISOString();
      await db`
        INSERT INTO runs (
          node_id, spec_id, suite_id, spec_name, spec_path, suite_key,
          status, stage, environment, env, metadata, created_at, finished_at
        )
        VALUES (
          ${id}, ${spec.id}, ${suite.id}, ${spec.name}, ${spec.path}, ${suite.key},
          ${status}, 'green', 'dev', '{}'::jsonb, '{}'::jsonb,
          ${createdAt}::timestamptz, ${createdAt}::timestamptz
        )
      `;
    }
    const invalidId = `run_${crypto.randomUUID()}`;
    const invalidCreatedAt = new Date(baseTime - 1000).toISOString();
    await db`
      INSERT INTO runs (
        node_id, spec_id, suite_id, spec_name, spec_path, suite_key,
        status, stage, environment, env, metadata, created_at, finished_at
      )
      VALUES (
        ${invalidId}, ${spec.id}, ${suite.id}, ${spec.name}, ${spec.path}, ${suite.key},
        'weird', 'green', 'dev', '{}'::jsonb, '{}'::jsonb,
        ${invalidCreatedAt}::timestamptz, ${invalidCreatedAt}::timestamptz
      )
    `;

    expect((await runSummariesForSpecs(db, [])).size).toBe(0);
    expect((await runSummariesForSpecs(db, ["", ""])).size).toBe(0);
    const summaries = await store.runSummaries([spec.id, emptySpec.id, ""]);
    expect(summaries.get(spec.id)).toEqual({
      total: 7,
      passed: 1,
      failed: 1,
      errored: 1,
      running: 2,
      unavailable: 1,
      cancelled: 1,
      latestStatus: null,
    });
    expect(summaries.get(emptySpec.id)).toEqual({
      total: 0,
      passed: 0,
      failed: 0,
      errored: 0,
      running: 0,
      unavailable: 0,
      cancelled: 0,
      latestStatus: null,
    });
    expect(summaries.has("")).toBe(false);

    expect((await latestRunPerSpec(db, [])).size).toBe(0);
    const latest = await store.latestRuns([spec.id, "", emptySpec.id]);
    expect(latest.get(spec.id)?.status).toBe("running");
    expect(latest.has(emptySpec.id)).toBe(false);
    const weirdRun = await store.getRun(invalidId);
    expect(weirdRun?.status).toBe("errored");
    expect(weirdRun?.expectation).toBe("unmet");
    expect(await store.getRun(tag("missing-run"))).toBeNull();

    const fakeDb = ((first: unknown) =>
      typeof first === "string"
        ? first
        : Promise.resolve([
            { node_id: "fake", spec_id: null, status: "passed" },
          ])) as unknown as Database;
    expect((await latestRunPerSpec(fakeDb, ["x"])).size).toBe(0);

    const bySpec = await store.listRuns({ specId: spec.id });
    expect(bySpec).toHaveLength(8);
    const bySuite = await store.listRuns({ suiteId: suite.id });
    expect(bySuite.some((entry) => entry.specId === spec.id)).toBe(true);
    const filtered = await store.listRuns({
      specId: spec.id,
      suiteId: suite.id,
      status: "passed",
      limit: 1.9,
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.status).toBe("passed");
    expect(await store.listRuns({ specId: spec.id, limit: 0 })).toHaveLength(8);
  });

  it("snapshots the spec surface from builder metadata onto recorded runs", async () => {
    const suite = await makeSuite();
    const apiSpec = await makeSpec(suite.id, { metadata: { builder: "api" } });
    const uiSpec = await makeSpec(suite.id, { metadata: { builder: "ui-scenario" } });

    const apiTarget = await targetFor(apiSpec.id);
    const uiTarget = await targetFor(uiSpec.id);
    expect(apiTarget.specMetadata).toEqual({ builder: "api" });

    const apiRun = await recordSimpleRun(apiTarget);
    const uiRun = await recordSimpleRun(uiTarget);
    expect(apiRun.metadata.specSurface).toBe("api");
    expect(uiRun.metadata.specSurface).toBe("ui");
  });
});
