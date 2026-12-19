import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

export function requestId(): MiddlewareHandler {
  return async (c, next) => {
    const inbound = c.req.header("x-request-id");
    const id = inbound && inbound.length <= 200 ? inbound : crypto.randomUUID();

    c.set("requestId", id);
    c.header("X-Request-Id", id);

    await next();
  };
}

type Level = "info" | "warn" | "error";

export function requestLogger(): MiddlewareHandler {
  return async (c, next) => {
    const startedAt = performance.now();
    const { method } = c.req;
    const path = new URL(c.req.url).pathname;

    try {
      await next();
    } catch (error) {
      log("error", `${method} ${path} failed`, c, {
        durationMs: round(performance.now() - startedAt),
        error: describe(error),
      });
      throw error;
    }

    const status = c.res.status;
    log(status >= 500 ? "error" : status >= 400 ? "warn" : "info", `${method} ${path}`, c, {
      status,
      durationMs: round(performance.now() - startedAt),
    });
  };
}

function log(
  level: Level,
  message: string,
  c: Context,
  extra: Record<string, unknown>,
) {
  const entry = {
    level,
    message,
    timestamp: new Date().toISOString(),
    requestId: (c.get("requestId") as string | undefined) ?? null,
    ...extra,
  };

  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

function describe(error: unknown): string {
  if (error instanceof HTTPException) {
    return `${error.status}: ${error.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
