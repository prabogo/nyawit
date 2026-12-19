import { HTTPException } from "hono/http-exception";
import type { ZodType } from "zod";

import { actorOf } from "./credential";
import { maskEnv, maskEnvByEnvironment } from "./secret-env";
import { describeIssues } from "./suite-validation";
import { isUniqueViolation } from "./suite-store";
import type { AuthenticatedUser } from "../types";

export async function readJson(c: {
  req: { json: () => Promise<unknown> };
}): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new HTTPException(400, { message: "Request body must be valid JSON" });
  }
}

export async function readOptionalJson(c: {
  req: { text: () => Promise<string> };
}): Promise<unknown> {
  const text = await c.req.text();
  if (text.trim() === "") {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HTTPException(400, { message: "Request body must be valid JSON" });
  }
}

export function parseBody<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new HTTPException(422, { message: describeIssues(result.error) });
  }
  return result.data;
}

export function actor(c: { get: (key: "user") => AuthenticatedUser }): string {
  return actorOf(c.get("user"));
}

export function duplicateError(
  error: unknown,
  field: string,
  value: string,
  message: string,
): HTTPException {
  if (isUniqueViolation(error)) {
    return new HTTPException(409, {
      message: `${field}: ${message} (${value})`,
      cause: { reason: "duplicate" },
    });
  }
  throw error;
}

export function hideEnv<T extends object>(value: T): T {
  const record = value as Record<string, unknown>;
  if (!record.env || typeof record.env !== "object") {
    return value;
  }
  const env = record.env as Record<string, string>;
  const byEnvironment = record.envByEnvironment as
    | Record<string, Record<string, string>>
    | undefined;
  return {
    ...value,
    env: maskEnv(env),
    ...(byEnvironment
      ? { envByEnvironment: maskEnvByEnvironment(byEnvironment) }
      : {}),
  };
}
