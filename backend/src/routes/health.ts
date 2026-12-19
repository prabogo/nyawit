import { Hono } from "hono";

import type { AppBindings } from "../types";

const startedAt = Date.now();
const VERSION = process.env.APP_VERSION ?? "0.1.0";

export const healthRoutes = new Hono<AppBindings>();

healthRoutes.get("/health", (c) =>
  c.json({
    status: "ok",
    service: "nyawit-backend",
    version: VERSION,
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    timestamp: new Date().toISOString(),
  }),
);

export function readyRoutes(pingDatabase: () => Promise<boolean>) {
  const routes = new Hono<AppBindings>();

  routes.get("/ready", async (c) => {
    const database = await pingDatabase();

    return c.json(
      {
        status: database ? "ready" : "degraded",
        checks: { database: database ? "ok" : "unreachable" },
        version: VERSION,
        timestamp: new Date().toISOString(),
      },
      database ? 200 : 503,
    );
  });

  return routes;
}
