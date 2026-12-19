import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const DB_PATH = process.env.DB_PATH ?? "memory://";
const DB_PORT = Number(process.env.DB_PORT ?? 5432);
const DB_HOST = process.env.DB_HOST ?? "127.0.0.1";

function log(event: Record<string, unknown>): void {
  console.log(JSON.stringify({ level: "info", ...event, timestamp: new Date().toISOString() }));
}

export async function main(): Promise<void> {
  const db = new PGlite(DB_PATH);
  await db.waitReady;

  const server = new PGLiteSocketServer({
    db,
    port: DB_PORT,
    host: DB_HOST,
    maxConnections: 8,
  });
  await server.start();

  log({
    message: "nyawit-desktop-db listening",
    host: DB_HOST,
    port: DB_PORT,
    path: DB_PATH,
  });

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) {
      return;
    }
    stopping = true;
    log({ message: `Received ${signal}, closing database` });
    await server.stop();
    await db.close();
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

if (import.meta.main) await main();
