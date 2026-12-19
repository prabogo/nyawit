import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { createDatabase, migrate, type Database } from "../src/db/client";
import { createSuiteStore } from "../src/lib/suite-store";
import { createTestCycleStore } from "../src/lib/test-cycle-store";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DATABASE_URL)("test cycle store (real PostgreSQL)", () => {
  let db: Database;
  let cycles: ReturnType<typeof createTestCycleStore>;
  let suiteId = "";
  let specId = "";

  beforeAll(async () => {
    db = createDatabase({
      url: TEST_DATABASE_URL!,
      maxConnections: 4,
      connectionTimeoutSeconds: 10,
    });
    await migrate(db);

    cycles = createTestCycleStore(db);
    const suiteStore = createSuiteStore(db);
    const suffix = crypto.randomUUID().slice(0, 8);

    const suite = await suiteStore.createSuite(
      {
        key: `cycletest-${suffix}`,
        name: `Cycle test ${suffix}`,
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
        path: `e2e/cycle-${suffix}.spec.ts`,
        name: `Cycle spec ${suffix}`,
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
      await createSuiteStore(db).deleteSuite(suiteId);
    }
    await db.close({ timeout: 5 });
  });

  it("starts a cycle at red_expected with the current spec version", async () => {
    const cycle = await cycles.create({
      specId,
      specVersion: 1,
      createdBy: "user",
    });

    expect(cycle).not.toBeNull();
    expect(cycle?.status).toBe("red_expected");
    expect(cycle?.redRunId).toBeNull();
    expect(cycle?.verdict).toBe("pending");
    expect(cycle?.definitionOfDone.passed).toBe(false);
  });

  it("reads the current cycle, updates it and lists by spec", async () => {
    const cycle = await cycles.create({ specId, specVersion: 1, createdBy: null });
    const id = cycle!.id;

    const current = await cycles.currentForSpec(specId);
    expect(current?.id).toBe(id);

    const updated = await cycles.update(id, { status: "stale" });
    expect(updated?.status).toBe("stale");

    const list = await cycles.list({ specId });
    expect(list.some((entry) => entry.id === id)).toBe(true);
  });

  it("reports the joined spec and suite labels", async () => {
    const cycle = await cycles.create({ specId, specVersion: 1, createdBy: null });
    expect(cycle?.specId).toBe(specId);
    expect(cycle?.specName).toBeTruthy();
    expect(cycle?.suiteKey).toBeTruthy();
  });
});
