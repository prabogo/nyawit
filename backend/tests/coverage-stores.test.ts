import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { createDatabase, migrate, type Database } from "../src/db/client";
import { createSuiteStore } from "../src/lib/suite-store";
import { createE2eFlowStore } from "../src/lib/e2e-flow-store";
import { createTestCycleStore } from "../src/lib/test-cycle-store";
import type { E2eFlowInput } from "../src/lib/e2e-flow-model";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DATABASE_URL)("domain store coverage", () => {
  let db: Database;
  let suiteStore: ReturnType<typeof createSuiteStore>;
  let suiteId = "";
  let specId = "";

  beforeAll(async () => {
    db = createDatabase({
      url: TEST_DATABASE_URL!,
      maxConnections: 4,
      connectionTimeoutSeconds: 10,
    });
    await migrate(db);
    suiteStore = createSuiteStore(db);
    const suffix = crypto.randomUUID().slice(0, 8);
    const suite = await suiteStore.createSuite(
      {
        key: `covstore-${suffix}`,
        name: `Coverage store ${suffix}`,
        baseUrl: "https://example.test",
        env: {},
        browser: null,
        specPattern: "e2e/**/*.spec.ts",
        description: null,
        metadata: {},
      },
      null,
    );
    suiteId = suite.id;
    const spec = await suiteStore.createSpec(
      {
        suiteId: suite.id,
        path: `e2e/covstore-${suffix}.spec.ts`,
        name: `Coverage spec ${suffix}`,
        description: null,
        content: 'describe("x", () => { it("y", () => {}) })',
        env: {},
        metadata: {},
      },
      null,
    );
    specId = spec.id;
  });

  afterAll(async () => {
    if (suiteId) {
      await suiteStore.deleteSuite(suiteId);
    }
    await db.close({ timeout: 5 });
  });

  it("lists and searches e2e flows", async () => {
    const flows = createE2eFlowStore(db);
    const suffix = crypto.randomUUID().slice(0, 8);
    const base = (key: string, name: string, description: string): E2eFlowInput => ({
      key: `${key}-${suffix}`,
      name,
      description,
      env: {},
      metadata: {},
      steps: [
        {
          kind: "spec",
          specId,
          nameOverride: null,
          delaySeconds: 0,
          metadata: {},
        },
      ],
    });

    const alpha = await flows.createFlow(
      base("alpha", `Alpha ${suffix}`, "checkout flow"),
      null,
    );
    const beta = await flows.createFlow(
      base("beta", `Beta ${suffix}`, "other"),
      null,
    );

    try {
      const all = await flows.listFlows();
      expect(all.some((flow) => flow.id === alpha.id)).toBe(true);
      expect(all.some((flow) => flow.id === beta.id)).toBe(true);

      const byKey = await flows.listFlows({ search: `alpha-${suffix}` });
      expect(byKey.map((flow) => flow.id)).toEqual([alpha.id]);

      const byDescription = await flows.listFlows({ search: "checkout" });
      expect(byDescription.some((flow) => flow.id === alpha.id)).toBe(true);
      expect(byDescription.some((flow) => flow.id === beta.id)).toBe(false);

      const byName = await flows.listFlows({ search: `BETA ${suffix}` });
      expect(byName.map((flow) => flow.id)).toEqual([beta.id]);

      const blank = await flows.listFlows({ search: "   " });
      expect(blank.length).toBeGreaterThanOrEqual(2);

      const none = await flows.listFlows({ search: "no-such-flow-xyz" });
      expect(none).toEqual([]);
    } finally {
      await flows.deleteFlow(alpha.id);
      await flows.deleteFlow(beta.id);
    }
  });

  it("covers cycle joins, latest lookup, empty updates and attachRun", async () => {
    const cycles = createTestCycleStore(db);
    const suffix = crypto.randomUUID().slice(0, 8);
    const runId = (label: string) => `run_${label}_${suffix}`;
    const redId = runId("red");
    const greenId = runId("green");
    const refactorId = runId("refactor");
    const weirdId = runId("weird");

    for (const [id, status, version] of [
      [redId, "failed", 2],
      [greenId, "passed", 2],
      [refactorId, "passed", 2],
      [weirdId, "not-a-status", 1],
    ] as const) {
      await db`
        INSERT INTO ${db("runs")} (
          node_id, spec_id, suite_id, spec_name, spec_path, suite_key,
          status, spec_version
        )
        VALUES (
          ${id}, ${specId}, ${suiteId}, 'Spec', 'e2e/spec.spec.ts', 'demo',
          ${status}, ${version}
        )
      `;
    }

    try {
      expect(await cycles.get(`missing_${suffix}`)).toBeNull();
      expect(await cycles.latestForSpec(`missing_${suffix}`)).toBeNull();
      expect(await cycles.currentForSpec(`missing_${suffix}`)).toBeNull();

      const cycle = await cycles.create({
        specId,
        specVersion: 2,
        createdBy: "user",
        metadata: { origin: "test" },
      });
      expect(cycle).not.toBeNull();

      const unchanged = await cycles.update(cycle!.id, {});
      expect(unchanged?.status).toBe("red_expected");

      const updated = await cycles.update(cycle!.id, {
        status: "complete",
        specVersion: 2,
        redRunId: redId,
        greenRunId: greenId,
        refactorRunId: refactorId,
        completedAt: "2026-01-01T00:00:00.000Z",
      });
      expect(updated?.status).toBe("complete");
      expect(updated?.redRun).toEqual({
        id: redId,
        status: "failed",
        specVersion: 2,
      });
      expect(updated?.greenRun).toEqual({
        id: greenId,
        status: "passed",
        specVersion: 2,
      });
      expect(updated?.refactorRun).toEqual({
        id: refactorId,
        status: "passed",
        specVersion: 2,
      });
      expect(updated?.signoffRunId).toBe(refactorId);
      expect(updated?.completedAt).not.toBeNull();
      expect(updated?.metadata).toEqual({ origin: "test" });

      const cleared = await cycles.update(cycle!.id, {
        clearGreenRunId: true,
        clearRefactorRunId: true,
        redRunId: weirdId,
      });
      expect(cleared?.greenRunId).toBeNull();
      expect(cleared?.refactorRunId).toBeNull();
      expect(cleared?.redRun?.status).toBe("errored");

      await cycles.attachRun(cycle!.id, redId);
      const attached = await db<{ cycle_id: string | null }[]>`
        SELECT cycle_id FROM ${db("runs")} WHERE node_id = ${redId}
      `;
      expect(attached[0]!.cycle_id).toBe(cycle!.id);

      await Bun.sleep(5);
      const second = await cycles.create({
        specId,
        specVersion: 3,
        createdBy: null,
      });
      const latest = await cycles.latestForSpec(specId);
      expect(latest?.id).toBe(second!.id);

      const completeList = await cycles.list({
        specId,
        status: "complete",
        limit: 1,
      });
      expect(completeList).toHaveLength(1);
      expect(completeList[0]!.id).toBe(cycle!.id);

      const abandoned = await cycles.update(second!.id, {
        status: "abandoned",
        abandonedAt: "2026-01-02T00:00:00.000Z",
      });
      expect(abandoned?.status).toBe("abandoned");
      expect(abandoned?.abandonedAt).not.toBeNull();
      expect(await cycles.currentForSpec(specId)).toBeNull();

      const fresh = await cycles.create({ specId, specVersion: 3, createdBy: null });
      expect((await cycles.currentForSpec(specId))?.id).toBe(fresh!.id);
    } finally {
      await db`DELETE FROM ${db("test_cycles")} WHERE spec_id = ${specId}`;
      await db`DELETE FROM ${db("runs")} WHERE spec_id = ${specId}`;
    }
  });
});
