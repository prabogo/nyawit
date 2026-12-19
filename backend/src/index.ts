import { createApp, prepareDatabase } from "./app";
import { ConfigError, toScreenshotConfig, toSecretsConfig } from "./config";
import { closeDatabase } from "./db/client";
import { applyEvidenceRetention } from "./lib/suite-store";
import { backfillSecrets, createSecretService } from "./lib/secret-env";

async function main() {
  let context: ReturnType<typeof createApp>;

  try {
    context = createApp();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(
        JSON.stringify({
          level: "error",
          message: "Refusing to start: invalid configuration",
          detail: error.message,
          timestamp: new Date().toISOString(),
        }),
      );
      process.exit(1);
    }
    throw error;
  }

  const { app, env, db, mockupApp } = context;

  try {
    const migration = await prepareDatabase(env, db);
    await backfillSecrets(db, createSecretService(toSecretsConfig(env)));
    try {
      await applyEvidenceRetention(db, env.EVIDENCE_RETENTION_DAYS, toScreenshotConfig(env));
    } catch (error) {
      console.warn(
        JSON.stringify({
          level: "warn",
          message: "evidence retention sweep failed",
          detail: error instanceof Error ? error.message : String(error),
          timestamp: new Date().toISOString(),
        }),
      );
    }
    console.log(
      JSON.stringify({
        level: "info",
        message: "database ready",
        applied: migration.applied,
        skipped: migration.skipped.length,
        timestamp: new Date().toISOString(),
      }),
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        message: "Refusing to start: database setup failed",
        detail: error instanceof Error ? error.message : String(error),
        timestamp: new Date().toISOString(),
      }),
    );
    process.exit(1);
  }

  const server = Bun.serve({
    hostname: env.HOST,
    port: env.PORT,
    fetch: app.fetch,
    maxRequestBodySize: toBytes(env.MAX_BODY_SIZE),
  });

  const mockupServer = Bun.serve({
    hostname: env.HOST,
    port: env.MOCKUP_PORT,
    fetch: mockupApp.fetch,
  });

  console.log(
    JSON.stringify({
      level: "info",
      message: "nyawit-backend listening",
      url: server.url.toString(),
      mockupOrigin: mockupServer.url.toString(),
      env: env.NODE_ENV,
      authMode: env.AUTH_MODE,
      issuer: env.AUTH_MODE === "local" ? "local" : env.OIDC_ISSUER,
      database: describeDatabase(env.DATABASE_URL),
      timestamp: new Date().toISOString(),
    }),
  );

  const shutdown = async (signal: string) => {
    console.log(
      JSON.stringify({
        level: "info",
        message: `Received ${signal}, shutting down`,
        timestamp: new Date().toISOString(),
      }),
    );
    await server.stop();
    await mockupServer.stop();
    await closeDatabase(db);
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

function describeDatabase(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return "unparseable";
  }
}

function toBytes(value: string): number {
  const match = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i.exec(value.trim());
  if (!match) {
    throw new ConfigError(`MAX_BODY_SIZE is not a valid size: "${value}"`);
  }

  const amount = Number(match[1]);
  const unit = (match[2] ?? "b").toLowerCase();
  const multipliers: Record<string, number> = {
    b: 1,
    kb: 1024,
    mb: 1024 ** 2,
    gb: 1024 ** 3,
  };

  return Math.floor(amount * (multipliers[unit] ?? 1));
}

await main();
