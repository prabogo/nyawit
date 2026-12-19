import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

import { migrate, type Database } from "../../backend/src/db/client";
import { jsonbParam } from "../../backend/src/lib/sanitize";

const MIGRATIONS = join(import.meta.dir, "..", "..", "backend", "migrations");

type SqlRows = Array<Record<string, unknown>>;

type VerifyClient = {
  <T = SqlRows>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T>;
  close: (options?: { timeout?: number }) => Promise<void>;
};

type VerifyDatabase = {
  close: () => Promise<void>;
};

type VerifyServer = {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  getServerConn: () => string;
};

type VerifyDependencies = {
  createTempDir: () => Promise<string>;
  removeTempDir: (dir: string) => Promise<void>;
  createDatabase: (dir: string) => VerifyDatabase;
  createServer: (db: VerifyDatabase) => VerifyServer;
  createClient: (url: string) => VerifyClient;
  applyMigrations: (client: VerifyClient, directory: string) => Promise<{ applied: string[] }>;
};

const defaultDependencies: VerifyDependencies = {
  createTempDir: () => mkdtemp(join(tmpdir(), "nyawit-pglite-")),
  removeTempDir: (dir) => rm(dir, { recursive: true, force: true }),
  createDatabase: (dir) => new PGlite(dir),
  createServer: (db) =>
    new PGLiteSocketServer({
      db: db as PGlite,
      host: "127.0.0.1",
      port: 0,
      maxConnections: 2,
    }),
  createClient: (url) => new Bun.SQL(url, { max: 1, prepare: false }),
  applyMigrations: (client, directory) => migrate(client as unknown as Database, directory),
};

export async function main(dependencies: VerifyDependencies = defaultDependencies): Promise<void> {
  const dir = await dependencies.createTempDir();
  const db = dependencies.createDatabase(dir);
  const server = dependencies.createServer(db);

  try {
    await server.start();
    const connection = server.getServerConn();
    const url = `postgres://postgres:postgres@${connection}/postgres`;

    const client = dependencies.createClient(url);
    try {
      const result = await dependencies.applyMigrations(client, MIGRATIONS);
      console.log(`applied ${result.applied.length} migrations`);

      const expected = [
        "suites",
        "specs",
        "spec_versions",
        "runs",
        "run_tests",
        "e2e_flows",
        "e2e_flow_steps",
        "e2e_flow_runs",
        "e2e_flow_run_steps",
        "api_tokens",
        "run_screenshots",
        "run_traces",
        "assets",
        "spec_assets",
        "run_signoffs",
        "audit_events",
        "environments",
        "test_cycles",
        "secret_keys",
        "contracts",
        "contract_shots",
        "contract_evaluations",
        "schema_migrations",
      ];

      for (const table of expected) {
        const [row] = await client<Array<{ name: string | null }>>`
          SELECT to_regclass(${`public.${table}`}) AS name
        `;
        if (!row?.name) {
          throw new Error(`Missing table after migration: ${table}`);
        }
      }

      const [shotPath] = await client<Array<{ name: string | null }>>`
        SELECT column_name AS name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'run_screenshots'
          AND column_name = 'storage_path'
      `;
      if (!shotPath?.name) {
        throw new Error("Missing run_screenshots.storage_path after migration");
      }

      await client`
        INSERT INTO suites (node_id, key, name, env, metadata)
        VALUES (${"suite_pglite"}, ${"pglite"}, ${"PGlite"}, ${jsonbParam({ tenant: "qa" })}::text::jsonb, ${jsonbParam({})}::text::jsonb)
      `;
      const [suite] = await client<Array<{ tenant: string | null }>>`
        SELECT env->>'tenant' AS tenant FROM suites WHERE node_id = ${"suite_pglite"}
      `;
      if (suite?.tenant !== "qa") {
        throw new Error("JSONB round-trip failed");
      }

      await client`
        INSERT INTO schema_migrations (name) VALUES (${"schema_migrations"})
        ON CONFLICT (name) DO NOTHING
      `;
    } finally {
      await client.close({ timeout: 1 }).catch(() => {});
    }

    for (let i = 0; i < 2; i++) {
      const reconnect = dependencies.createClient(url);
      try {
        const [row] = await reconnect<Array<{ name: string }>>`
          SELECT name FROM suites WHERE node_id = ${"suite_pglite"}
        `;
        if (row?.name !== "PGlite") {
          throw new Error("Token-style query failed after reconnect");
        }

        const [json] = await reconnect<Array<{ env: { tenant: string } | null }>>`
          SELECT ${jsonbParam({ tenant: "reconnect" })}::text::jsonb AS env
        `;
        if (json?.env?.tenant !== "reconnect") {
          throw new Error("JSONB round-trip failed after reconnect");
        }

        const ids = await reconnect<Array<{ value: string }>>`
          SELECT jsonb_array_elements_text(${jsonbParam(["a", "b"])}::text::jsonb) AS value
        `;
        if (ids.length !== 2) {
          throw new Error("JSONB array round-trip failed after reconnect");
        }
      } finally {
        await reconnect.close({ timeout: 1 }).catch(() => {});
      }
    }

    console.log("pglite migration compatibility: OK");
  } finally {
    await server.stop().catch(() => {});
    await db.close().catch(() => {});
    await dependencies.removeTempDir(dir);
  }
}

if (import.meta.main) await main();
