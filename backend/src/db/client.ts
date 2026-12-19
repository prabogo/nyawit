import { SQL } from "bun";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readdir } from "node:fs/promises";

export type Database = SQL;

export type DatabaseConfig = {
  url: string;
  maxConnections: number;
  connectionTimeoutSeconds: number;
  prepare?: boolean;
};

export function createDatabase(config: DatabaseConfig): Database {
  return new SQL(config.url, {
    max: config.maxConnections,
    idleTimeout: 30,
    connectionTimeout: config.connectionTimeoutSeconds,
    prepare: config.prepare ?? false,
    onclose: (client) => {
      console.warn(
        JSON.stringify({
          level: "warn",
          message: "PostgreSQL connection closed",
          timestamp: new Date().toISOString(),
        }),
      );
      void client;
    },
  });
}

export async function closeDatabase(db: Database): Promise<void> {
  await db.close({ timeout: 5 });
}

export type MigrationResult = {
  applied: string[];
  skipped: string[];
};

export function resolveMigrationsDir(
  configured: readonly (string | undefined)[] = [
    process.env.MIGRATIONS_DIR,
    join(process.cwd(), "migrations"),
    join(import.meta.dir, "..", "..", "migrations"),
  ],
): string {
  const candidates = configured.filter(
    (candidate): candidate is string => Boolean(candidate),
  );

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Migrations directory not found. Looked in: ${candidates.join(", ")}`,
  );
}

export async function migrate(
  db: Database,
  directory = resolveMigrationsDir(),
): Promise<MigrationResult> {
  const files = (await readdir(directory))
    .filter((name) => name.endsWith(".sql"))
    .sort();

  const applied: string[] = [];
  const skipped: string[] = [];

  const table = (db as unknown as (name: string) => unknown)("schema_migrations");
  const rows = (await db`SELECT name FROM ${table} WHERE true`.catch(
    () => [] as Array<{ name: string }>,
  )) as Array<{ name: string }>;
  const done = new Set<string>(rows.map((row) => row.name));

  for (const file of files) {
    if (done.has(file)) {
      skipped.push(file);
      continue;
    }

    const sqlText = await Bun.file(join(directory, file)).text();

    await db.begin(async (tx) => {
      await tx.unsafe(sqlText);
      await tx`INSERT INTO ${tx("schema_migrations")} ${tx({ name: file })} ON CONFLICT (name) DO NOTHING`;
    });

    applied.push(file);
  }

  return { applied, skipped };
}

export async function pingDatabase(db: Database): Promise<boolean> {
  try {
    await db`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}
