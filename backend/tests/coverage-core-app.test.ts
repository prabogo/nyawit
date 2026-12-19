import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createApp, prepareDatabase } from "../src/app";
import { loadEnv } from "../src/config";
import { createDatabase, migrate, type Database } from "../src/db/client";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const TOKEN = "local-app-test-token-0123456789";
const AUTH = {
  authorization: `Bearer ${TOKEN}`,
  "content-type": "application/json",
};

function localEnv(overrides: Record<string, string> = {}) {
  return loadEnv({
    AUTH_MODE: "local",
    LOCAL_AUTH_TOKEN: TOKEN,
    DATABASE_URL:
      TEST_DATABASE_URL ?? "postgres://nyawit:nyawit@127.0.0.1:5432/nyawit",
    DATABASE_PREPARE: "false",
    ...overrides,
  });
}

describe("app coverage without database writes", () => {
  it("skips migrations when disabled", async () => {
    const env = loadEnv({
      AUTH_MODE: "local",
      LOCAL_AUTH_TOKEN: TOKEN,
      DATABASE_URL: "postgres://nyawit:nyawit@127.0.0.1:5432/nyawit",
      DATABASE_MIGRATE_ON_BOOT: "false",
    });
    expect(await prepareDatabase(env, {} as Database)).toEqual({
      applied: [],
      skipped: [],
    });
  });

  it("creates an app with the local process runner", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nyawit-process-runner-"));
    const app = createApp({
      env: localEnv({
        RUNNER_MODE: "local",
        RUNNER_BIN: "/bin/true",
        RUNNER_WORK_DIR: dir,
      }),
    });
    try {
      const response = await app.app.request("/api/runner/status", {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as { runnerKind: string };
      expect(body.runnerKind).toBe("local");
    } finally {
      await app.db.close({ timeout: 2 }).catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!TEST_DATABASE_URL)("app coverage with database", () => {
  let setupDb: Database;

  beforeAll(async () => {
    setupDb = createDatabase({
      url: TEST_DATABASE_URL!,
      maxConnections: 4,
      connectionTimeoutSeconds: 10,
    });
    await migrate(setupDb);
  });

  afterAll(async () => {
    await setupDb.close({ timeout: 5 }).catch(() => undefined);
  });

  async function seedSpec(suffix: string): Promise<{ suiteId: string; specId: string }> {
    const suiteId = `suite_app_${suffix}`;
    const specId = `spec_app_${suffix}`;
    await setupDb`
      INSERT INTO ${setupDb("suites")} (
        node_id, key, name, env, env_by_environment
      ) VALUES (
        ${suiteId},
        ${`app-${suffix}`},
        ${"App Coverage"},
        ${"{}"}::text::jsonb,
        ${"{}"}::text::jsonb
      )
    `;
    await setupDb`
      INSERT INTO ${setupDb("specs")} (
        node_id, suite_id, path, name, content, checksum, size_bytes, env, env_by_environment
      ) VALUES (
        ${specId},
        ${suiteId},
        ${`e2e/app-${suffix}.spec.ts`},
        ${"App Spec"},
        ${"// spec"},
        ${`checksum-${suffix}`},
        ${8},
        ${"{}"}::text::jsonb,
        ${"{}"}::text::jsonb
      )
    `;
    return { suiteId, specId };
  }

  async function seedRun(
    id: string,
    suiteId: string,
    specId: string,
    options: { status?: string; cycleId?: string | null } = {},
  ): Promise<string> {
    await setupDb`
      INSERT INTO ${setupDb("runs")} (
        node_id, suite_id, spec_id, status, evidence_digest, spec_version, cycle_id
      ) VALUES (
        ${id},
        ${suiteId},
        ${specId},
        ${options.status ?? "passed"},
        ${`digest-${id}`},
        ${1},
        ${options.cycleId ?? null}
      )
    `;
    return id;
  }

  async function seedCycle(
    id: string,
    specId: string,
    runId: string,
    status: string,
  ): Promise<void> {
    await setupDb`
      INSERT INTO ${setupDb("test_cycles")} (
        node_id, spec_id, spec_version, status, green_run_id
      ) VALUES (
        ${id}, ${specId}, ${3}, ${status}, ${runId}
      )
    `;
  }

  async function cleanupSuite(suiteId: string): Promise<void> {
    await setupDb`DELETE FROM ${setupDb("test_cycles")} WHERE spec_id IN (SELECT node_id FROM ${setupDb("specs")} WHERE suite_id = ${suiteId})`;
    await setupDb`UPDATE ${setupDb("runs")} SET cycle_id = NULL WHERE suite_id = ${suiteId}`;
    await setupDb`DELETE FROM ${setupDb("suites")} WHERE node_id = ${suiteId}`;
  }

  async function signoff(
    app: ReturnType<typeof createApp>["app"],
    runId: string,
    payload: Record<string, unknown> = { decision: "approved" },
  ): Promise<Response> {
    return app.request(`/api/runs/${runId}/signoff`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify(payload),
    });
  }

  it("evaluates the test cycle gate in off, warn and enforce modes", async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const { suiteId, specId } = await seedSpec(suffix);
    try {
      const offApp = createApp({ env: localEnv({ TEST_CYCLE_ENFORCE: "off" }) });
      try {
        const offRun = await seedRun(`run_off_${suffix}`, suiteId, specId);
        const response = await signoff(offApp.app, offRun);
        expect(response.status).toBe(201);
        const body = (await response.json()) as {
          policyResult: { checks: { id: string }[] };
        };
        expect(body.policyResult.checks.some((check) => check.id === "test_cycle")).toBe(
          false,
        );
      } finally {
        await offApp.db.close({ timeout: 2 }).catch(() => undefined);
      }

      const warnApp = createApp({ env: localEnv({ TEST_CYCLE_ENFORCE: "warn" }) });
      try {
        const noCycleRun = await seedRun(`run_warn_none_${suffix}`, suiteId, specId);
        const noCycleResponse = await signoff(warnApp.app, noCycleRun);
        expect(noCycleResponse.status).toBe(201);
        const noCycleBody = (await noCycleResponse.json()) as {
          policyResult: { checks: { id: string; ok: boolean; detail: string }[] };
        };
        const noCycleCheck = noCycleBody.policyResult.checks.find(
          (check) => check.id === "test_cycle",
        )!;
        expect(noCycleCheck.ok).toBe(true);
        expect(noCycleCheck.detail).toContain("not part of a test cycle");
        expect(noCycleCheck.detail).toContain("(advisory)");

        const failedRun = await seedRun(`run_warn_failed_${suffix}`, suiteId, specId, {
          status: "failed",
        });
        const failedResponse = await signoff(warnApp.app, failedRun, {
          decision: "approved",
          override: true,
          comment: "known issue",
        });
        expect(failedResponse.status).toBe(201);
        const failedBody = (await failedResponse.json()) as {
          policyResult: { checks: { id: string }[] };
        };
        expect(
          failedBody.policyResult.checks.some((check) => check.id === "test_cycle"),
        ).toBe(false);

        const incompleteRunId = `run_warn_incomplete_${suffix}`;
        const incompleteCycle = `cycle_warn_incomplete_${suffix}`;
        await seedRun(incompleteRunId, suiteId, specId, {
          cycleId: incompleteCycle,
        });
        await seedCycle(incompleteCycle, specId, incompleteRunId, "green_expected");
        const incompleteResponse = await signoff(warnApp.app, incompleteRunId);
        expect(incompleteResponse.status).toBe(201);
        const incompleteBody = (await incompleteResponse.json()) as {
          policyResult: { checks: { id: string; detail: string }[] };
        };
        const incompleteCheck = incompleteBody.policyResult.checks.find(
          (check) => check.id === "test_cycle",
        )!;
        expect(incompleteCheck.detail).toContain("green_expected");
        expect(incompleteCheck.detail).toContain("(advisory)");

        const completeRunId = `run_warn_complete_${suffix}`;
        const completeCycle = `cycle_warn_complete_${suffix}`;
        await seedRun(completeRunId, suiteId, specId, { cycleId: completeCycle });
        await seedCycle(completeCycle, specId, completeRunId, "complete");
        const completeResponse = await signoff(warnApp.app, completeRunId);
        expect(completeResponse.status).toBe(201);
        const completeBody = (await completeResponse.json()) as {
          policyResult: { checks: { id: string; detail: string }[] };
        };
        const completeCheck = completeBody.policyResult.checks.find(
          (check) => check.id === "test_cycle",
        )!;
        expect(completeCheck.detail).toContain("complete on spec version 3");
        expect(completeCheck.detail).toContain("(advisory)");
      } finally {
        await warnApp.db.close({ timeout: 2 }).catch(() => undefined);
      }

      const enforceApp = createApp({
        env: localEnv({ TEST_CYCLE_ENFORCE: "enforce" }),
      });
      try {
        const missingRun = await seedRun(`run_enforce_none_${suffix}`, suiteId, specId);
        const missingResponse = await signoff(enforceApp.app, missingRun);
        expect(missingResponse.status).toBe(422);
        const missingBody = (await missingResponse.json()) as { detail: string };
        expect(missingBody.detail).toContain("not part of a test cycle");

        const badRunId = `run_enforce_bad_${suffix}`;
        const badCycle = `cycle_enforce_bad_${suffix}`;
        await seedRun(badRunId, suiteId, specId, { cycleId: badCycle });
        await seedCycle(badCycle, specId, badRunId, "green_expected");
        const badResponse = await signoff(enforceApp.app, badRunId);
        expect(badResponse.status).toBe(422);
        const badBody = (await badResponse.json()) as { detail: string };
        expect(badBody.detail).toContain("green_expected");
        expect(badBody.detail).not.toContain("(advisory)");

        const goodRunId = `run_enforce_good_${suffix}`;
        const goodCycle = `cycle_enforce_good_${suffix}`;
        await seedRun(goodRunId, suiteId, specId, { cycleId: goodCycle });
        await seedCycle(goodCycle, specId, goodRunId, "complete");
        const goodResponse = await signoff(enforceApp.app, goodRunId);
        expect(goodResponse.status).toBe(201);
        const goodBody = (await goodResponse.json()) as {
          policyResult: { checks: { id: string; ok: boolean; detail: string }[] };
        };
        const goodCheck = goodBody.policyResult.checks.find(
          (check) => check.id === "test_cycle",
        )!;
        expect(goodCheck.ok).toBe(true);
        expect(goodCheck.detail).toContain("complete on spec version 3");
        expect(goodCheck.detail).not.toContain("(advisory)");
      } finally {
        await enforceApp.db.close({ timeout: 2 }).catch(() => undefined);
      }
    } finally {
      await cleanupSuite(suiteId);
    }
  });

  it("loads assets for a run and reports missing asset files", async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const assetDir = await mkdtemp(join(tmpdir(), "nyawit-app-assets-"));
    const { suiteId, specId } = await seedSpec(suffix);
    const assetId = `asset_ok_${suffix}`;
    const missingAssetId = `asset_missing_${suffix}`;
    const app = createApp({ env: localEnv({ ASSETS_DIR: assetDir }) });
    try {
      const relative = `asset_ok_${suffix}/file.txt`;
      await mkdir(join(assetDir, `asset_ok_${suffix}`), { recursive: true });
      await writeFile(join(assetDir, relative), "hello asset");
      await setupDb`
        INSERT INTO ${setupDb("assets")} (
          node_id, name, file_name, content_type, byte_size, sha256, storage_path
        ) VALUES (
          ${assetId}, ${"ok"}, ${"file.txt"}, ${"text/plain"}, ${11}, ${"sha1"}, ${relative}
        )
      `;
      await setupDb`
        INSERT INTO ${setupDb("assets")} (
          node_id, name, file_name, content_type, byte_size, sha256, storage_path
        ) VALUES (
          ${missingAssetId}, ${"missing"}, ${"gone.txt"}, ${"text/plain"}, ${5}, ${"sha2"}, ${`missing_${suffix}/gone.txt`}
        )
      `;
      await setupDb`
        INSERT INTO ${setupDb("spec_assets")} (spec_id, asset_id)
        VALUES (${specId}, ${assetId}), (${specId}, ${missingAssetId})
      `;

      const response = await app.app.request(`/api/specs/${specId}/run`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}` },
        body: "{}",
      });
      expect(response.status).toBe(201);
      const body = (await response.json()) as { status: string; error: string };
      expect(body.status).toBe("errored");
      expect(body.error).toContain("Missing asset file");
      expect(body.error).toContain(missingAssetId);
      expect(body.error).not.toContain(assetId + ",");
    } finally {
      await app.db.close({ timeout: 2 }).catch(() => undefined);
      await setupDb`DELETE FROM ${setupDb("spec_assets")} WHERE spec_id = ${specId}`;
      await setupDb`DELETE FROM ${setupDb("assets")} WHERE node_id IN (${assetId}, ${missingAssetId})`;
      await setupDb`DELETE FROM ${setupDb("suites")} WHERE node_id = ${suiteId}`;
      await rm(assetDir, { recursive: true, force: true });
    }
  });

  it("reads assets for recording uploads", async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const assetDir = await mkdtemp(join(tmpdir(), "nyawit-record-assets-"));
    const { suiteId } = await seedSpec(suffix);
    const assetId = `asset_rec_${suffix}`;
    const runner = Bun.serve({
      port: 0,
      fetch: (request) => {
        const path = new URL(request.url).pathname;
        if (path === "/record/start") {
          return Response.json({ sessionId: "runner-session-1" });
        }
        if (path === "/record/file") {
          return Response.json({ ok: true });
        }
        if (path === "/record/stop") {
          return Response.json({ steps: [] });
        }
        return new Response("missing", { status: 404 });
      },
    });
    const app = createApp({
      env: localEnv({
        ASSETS_DIR: assetDir,
        RUNNER_URL: `http://127.0.0.1:${runner.port}`,
        RUNNER_TOKEN: "runner-token",
      }),
    });
    try {
      const relative = `asset_rec_${suffix}/upload.txt`;
      await mkdir(join(assetDir, `asset_rec_${suffix}`), { recursive: true });
      await writeFile(join(assetDir, relative), "upload data");
      await setupDb`
        INSERT INTO ${setupDb("assets")} (
          node_id, name, file_name, content_type, byte_size, sha256, storage_path
        ) VALUES (
          ${assetId}, ${"upload"}, ${"upload.txt"}, ${"text/plain"}, ${11}, ${"sha3"}, ${relative}
        )
      `;

      const start = await app.app.request("/api/recordings", {
        method: "POST",
        headers: AUTH,
        body: JSON.stringify({
          suiteId,
          url: "https://example.test/start",
        }),
      });
      expect(start.status).toBe(201);
      const session = (await start.json()) as { id: string };

      const uploaded = await app.app.request(
        `/api/recordings/${session.id}/file`,
        {
          method: "POST",
          headers: AUTH,
          body: JSON.stringify({ assetId }),
        },
      );
      expect(uploaded.status).toBe(200);
      expect(await uploaded.json()).toEqual({ ok: true });

      const missing = await app.app.request(
        `/api/recordings/${session.id}/file`,
        {
          method: "POST",
          headers: AUTH,
          body: JSON.stringify({ assetId: "asset_missing" }),
        },
      );
      expect(missing.status).toBe(404);
    } finally {
      await app.db.close({ timeout: 2 }).catch(() => undefined);
      void runner.stop(true);
      await setupDb`DELETE FROM ${setupDb("assets")} WHERE node_id = ${assetId}`;
      await setupDb`DELETE FROM ${setupDb("suites")} WHERE node_id = ${suiteId}`;
      await rm(assetDir, { recursive: true, force: true });
    }
  });

  it("handles problem details and unexpected database errors", async () => {
    const app = createApp({ env: localEnv() });
    try {
      const httpError = await app.app.request("/api/suites/missing-suite", {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(httpError.status).toBe(404);
      const problem = (await httpError.json()) as { title: string; status: number };
      expect(problem.status).toBe(404);
      expect(problem.title).toBe("Not Found");

      await app.db.close({ timeout: 1 }).catch(() => undefined);
      const unexpected = await app.app.request("/api/suites", {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(unexpected.status).toBe(500);
      const body = (await unexpected.json()) as { title: string };
      expect(body.title).toBe("Internal Server Error");
    } finally {
      await app.db.close({ timeout: 1 }).catch(() => undefined);
    }
  });

  it("migrates on boot when enabled", async () => {
    const db = createDatabase({
      url: TEST_DATABASE_URL!,
      maxConnections: 1,
      connectionTimeoutSeconds: 5,
    });
    try {
      const env = loadEnv({
        AUTH_MODE: "local",
        LOCAL_AUTH_TOKEN: TOKEN,
        DATABASE_URL:
      TEST_DATABASE_URL ?? "postgres://nyawit:nyawit@127.0.0.1:5432/nyawit",
        DATABASE_MIGRATE_ON_BOOT: "true",
      });
      const result = await prepareDatabase(env, db);
      expect(Array.isArray(result.applied)).toBe(true);
      expect(Array.isArray(result.skipped)).toBe(true);
    } finally {
      await db.close({ timeout: 2 }).catch(() => undefined);
    }
  });
});
