import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  closeDatabase,
  createDatabase,
  migrate,
  pingDatabase,
  resolveMigrationsDir,
  type Database,
} from "../src/db/client";
import {
  createEnvironmentStore,
  DEFAULT_ENVIRONMENT_KEY,
  DEFAULT_ENVIRONMENTS,
  getEnvironment,
  listEnvironments,
  updateEnvironment,
} from "../src/lib/environment";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe("db client coverage", () => {
  it("resolves migrations directories and reports the missing case", async () => {
    const directory = resolveMigrationsDir();
    expect(directory.length).toBeGreaterThan(0);
    const skipped = resolveMigrationsDir([join(tmpdir(), "no-such-dir-xyz"), directory]);
    expect(skipped).toBe(directory);
    expect(() => resolveMigrationsDir([undefined, ""])).toThrow(
      "Migrations directory not found",
    );
    expect(() => resolveMigrationsDir([])).toThrow(
      "Migrations directory not found",
    );
  });

  it("returns false when ping fails", async () => {
    const failing = (() => {
      throw new Error("projection failed");
    }) as unknown as Database;
    expect(await pingDatabase(failing)).toBe(false);
  });

  it("runs migrations from an explicit directory and skips existing ones", async () => {
    const url = TEST_DATABASE_URL;
    if (!url) return;
    const db = createDatabase({
      url,
      maxConnections: 1,
      connectionTimeoutSeconds: 2,
      prepare: false,
    });
    try {
      const directory = await mkdtemp(join(tmpdir(), "nyawit-migrations-"));
      const suffix = crypto.randomUUID().slice(0, 8);
      const firstFile = `001_test_${suffix}.sql`;
      const secondFile = `002_more_${suffix}.sql`;
      const firstTable = `migration_probe_${suffix}`;
      const secondTable = `migration_probe2_${suffix}`;
      try {
        await writeFile(
          join(directory, firstFile),
          `CREATE TABLE IF NOT EXISTS ${firstTable} (id TEXT PRIMARY KEY)`,
        );
        await writeFile(
          join(directory, secondFile),
          `CREATE TABLE IF NOT EXISTS ${secondTable} (id TEXT PRIMARY KEY)`,
        );
        const first = await migrate(db, directory);
        expect(first.applied).toEqual([firstFile, secondFile]);
        const second = await migrate(db, directory);
        expect(second.applied).toEqual([]);
        expect(second.skipped).toEqual([firstFile, secondFile]);
        await db.unsafe(`DROP TABLE IF EXISTS ${firstTable}`);
        await db.unsafe(`DROP TABLE IF EXISTS ${secondTable}`);
        await db`DELETE FROM ${db("schema_migrations")} WHERE name IN (${firstFile}, ${secondFile})`;
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
      expect(await pingDatabase(db)).toBe(true);
    } finally {
      await closeDatabase(db);
    }
  });

  it("handles a database without a schema_migrations table", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nyawit-migrations-empty-"));
    try {
      const fake = ((first: TemplateStringsArray | string) => {
        if (typeof first === "string") return `"${first}"`;
        return Promise.reject(new Error("no migrations table"));
      }) as unknown as Database;
      expect(await migrate(fake, directory)).toEqual({
        applied: [],
        skipped: [],
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!TEST_DATABASE_URL)("environment store coverage", () => {
  let db: Database;
  let store: ReturnType<typeof createEnvironmentStore>;

  beforeAll(async () => {
    db = createDatabase({
      url: TEST_DATABASE_URL!,
      maxConnections: 4,
      connectionTimeoutSeconds: 10,
    });
    await migrate(db);
    store = createEnvironmentStore(db);
  });

  afterAll(async () => {
    await db`UPDATE ${db("environments")} SET is_default = false WHERE node_id <> 'env_dev'`;
    await db`UPDATE ${db("environments")} SET is_default = true WHERE node_id = 'env_dev'`;
    await db.close({ timeout: 5 });
  });

  it("constructs timestamp variants", async () => {
    const rows = [
      {
        node_id: "env_a",
        key: "a",
        name: "A",
        description: null,
        is_default: true,
        created_at: new Date("2026-01-01T00:00:00.000Z"),
        updated_at: null,
      },
      {
        node_id: "env_b",
        key: "b",
        name: "B",
        description: "desc",
        is_default: false,
        created_at: "2026-01-02T00:00:00.000Z",
        updated_at: "2026-01-03T00:00:00.000Z",
      },
      {
        node_id: "env_c",
        key: "c",
        name: "C",
        description: null,
        is_default: false,
        created_at: null,
        updated_at: null,
      },
    ];
    const fake = ((strings: TemplateStringsArray | string) => {
      if (typeof strings === "string") return `"${strings}"`;
      return Promise.resolve(rows);
    }) as unknown as Database;
    const listed = await listEnvironments(fake);
    expect(listed[0]).toMatchObject({
      id: "env_a",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: null,
    });
    expect(listed[1]).toMatchObject({
      createdAt: "2026-01-02T00:00:00.000Z",
      updatedAt: "2026-01-03T00:00:00.000Z",
    });
    expect(listed[2]).toMatchObject({ createdAt: null, updatedAt: null });
  });

  it("lists, gets, creates, updates and deletes environments", async () => {
    expect(DEFAULT_ENVIRONMENT_KEY).toBe("dev");
    expect(DEFAULT_ENVIRONMENTS.some((entry) => entry.isDefault)).toBe(true);

    const suffix = crypto.randomUUID().slice(0, 8);
    const key = `cov-${suffix}`;
    const created = await store.create({
      key,
      name: `Coverage ${suffix}`,
      description: null,
      isDefault: false,
    });
    expect(created.key).toBe(key);
    expect(created.isDefault).toBe(false);
    expect(created.description).toBeNull();
    expect(created.createdAt).not.toBeNull();

    expect(await store.get(created.id)).toMatchObject({ id: created.id });
    expect(await store.get(key.toUpperCase())).toMatchObject({ id: created.id });
    expect(await getEnvironment(db, "missing-environment")).toBeNull();

    const listed = await store.list();
    expect(listed.some((environment) => environment.id === created.id)).toBe(
      true,
    );

    const updated = await store.update(created.id, {
      key,
      name: `Coverage Updated ${suffix}`,
      description: "updated",
      isDefault: true,
    });
    expect(updated).toMatchObject({
      name: `Coverage Updated ${suffix}`,
      description: "updated",
      isDefault: true,
    });
    const currentDefault = await store.default();
    expect(currentDefault?.id).toBe(created.id);

    expect(
      await store.update("missing-environment", {
        key: "missing",
        name: "Missing",
        description: null,
      }),
    ).toBeNull();

    expect(await store.delete(created.id)).toBe(false);

    await store.update(created.id, {
      key,
      name: `Coverage Updated ${suffix}`,
      description: "updated",
      isDefault: false,
    });
    expect(await updateEnvironment(db, created.id, {
      key,
      name: `Coverage Final ${suffix}`,
      description: null,
      isDefault: false,
    })).toMatchObject({ name: `Coverage Final ${suffix}` });
    expect(await store.delete(created.id)).toBe(true);
    expect(await store.delete(created.id)).toBe(false);
    expect(await store.delete("missing-environment")).toBe(false);
  });
});
