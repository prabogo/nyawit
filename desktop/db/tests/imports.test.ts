import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { describe, expect, it, spyOn } from "bun:test";

import {
  closeDatabase,
  createDatabase,
  migrate,
  pingDatabase,
  resolveMigrationsDir,
  type Database,
} from "../../../backend/src/db/client";
import {
  jsonbParam,
  sanitizeJson,
  stripNullBytes,
} from "../../../backend/src/lib/sanitize";

function makeFakeDatabase(rows: Array<{ name: string }>, reject: boolean): Database {
  const tx = (...args: unknown[]) => {
    const first = args[0];
    if (typeof first === "string") {
      return first;
    }
    if (args.length === 1 && first !== null && typeof first === "object") {
      return JSON.stringify(first);
    }
    return Promise.resolve([]);
  };
  Object.assign(tx, {
    unsafe: async () => [],
  });

  const db = (...args: unknown[]) => {
    const first = args[0];
    if (typeof first === "string") {
      return first;
    }
    const strings = first as TemplateStringsArray;
    const sql = strings.join("");
    if (sql.includes("SELECT name")) {
      if (reject) {
        return Promise.reject(new Error("query failed"));
      }
      return Promise.resolve(rows);
    }
    return Promise.resolve([]);
  };
  Object.assign(db, {
    begin: async (callback: (transaction: typeof tx) => Promise<void>) => {
      await callback(tx);
    },
    close: async () => {},
  });
  return db as unknown as Database;
}

describe("desktop db imported helpers", () => {
  it("sanitizes strings, keys, arrays and scalar values", () => {
    expect(stripNullBytes("a\u0000b")).toBe("ab");
    expect(stripNullBytes("plain")).toBe("plain");
    const sanitized: unknown = sanitizeJson({
      "a\u0000b": ["x\u0000y", 1, null, true],
    });
    expect(sanitized).toEqual({
      ab: ["xy", 1, null, true],
    });
    expect(jsonbParam(null)).toBe("null");
  });

  it("resolves migration directories and reports missing candidates", () => {
    const migrations = resolveMigrationsDir();
    expect(migrations.endsWith(join("backend", "migrations"))).toBe(true);

    const temp = tmpdir();
    expect(resolveMigrationsDir([undefined, "/does-not-exist", temp])).toBe(temp);
    expect(() => resolveMigrationsDir(["/does-not-exist"])).toThrow(
      /Migrations directory not found/,
    );
  });

  it("skips applied migrations and handles history query failures", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nyawit-migrate-"));
    try {
      await writeFile(join(dir, "001_a.sql"), "SELECT 1;");
      await writeFile(join(dir, "002_b.sql"), "SELECT 2;");
      await writeFile(join(dir, "notes.txt"), "ignored");

      const skipped = await migrate(
        makeFakeDatabase([{ name: "001_a.sql" }], false),
        dir,
      );
      expect(skipped).toEqual({
        applied: ["002_b.sql"],
        skipped: ["001_a.sql"],
      });

      const recovered = await migrate(makeFakeDatabase([], true), dir);
      expect(recovered).toEqual({
        applied: ["001_a.sql", "002_b.sql"],
        skipped: [],
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("creates, pings and closes database connections and reports failures", async () => {
    const pglite = new PGlite("memory://");
    await pglite.waitReady;
    const server = new PGLiteSocketServer({
      db: pglite,
      host: "127.0.0.1",
      port: 0,
      maxConnections: 2,
    });
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    try {
      await server.start();
      const connection = server.getServerConn();
      const db = createDatabase({
        url: `postgres://postgres:postgres@${connection}/postgres`,
        maxConnections: 1,
        connectionTimeoutSeconds: 5,
        prepare: false,
      });
      expect(await pingDatabase(db)).toBe(true);
      await closeDatabase(db);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(warnSpy).toHaveBeenCalled();

      const failingQuery = Object.assign(
        () => Promise.reject(new Error("connection failed")),
        { close: async () => {} },
      );
      expect(await pingDatabase(failingQuery as unknown as Database)).toBe(false);

      const explicit = createDatabase({
        url: `postgres://postgres:postgres@${connection}/postgres`,
        maxConnections: 1,
        connectionTimeoutSeconds: 5,
        prepare: true,
      });
      await closeDatabase(explicit);
    } finally {
      warnSpy.mockRestore();
      await server.stop();
      await pglite.close();
    }
  });
});
