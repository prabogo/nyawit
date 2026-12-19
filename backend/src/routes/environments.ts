import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { requireAuth } from "../middleware/auth";
import { duplicateError, parseBody, readJson } from "../lib/route-helpers";
import {
  isEnvironmentKey,
  normaliseEnvironmentKey,
  type EnvironmentInput,
  type EnvironmentStoreApi,
} from "../lib/environment";
import type { AppBindings, VerifyToken } from "../types";

const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const environmentSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, "An environment needs a key")
    .max(60, "Keep the key under 60 characters")
    .transform(normaliseEnvironmentKey)
    .refine(isEnvironmentKey, {
      message: "Use letters, digits, dots, dashes and underscores",
    }),
  name: z.string().trim().min(1, "An environment needs a name").max(120),
  description: optionalText,
  isDefault: z.boolean().optional().default(false),
});

export function environmentRoutes(
  verifyToken: VerifyToken,
  store: EnvironmentStoreApi,
  portalGroups: readonly string[],
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  const guard = requireAuth(verifyToken, portalGroups);

  routes.get("/", guard, async (c) => {
    const environments = await store.list();
    return c.json({
      environments,
      defaultEnvironment:
        environments.find((environment) => environment.isDefault)?.key ??
        environments[0]?.key ??
        null,
    });
  });

  routes.post("/", guard, async (c) => {
    const payload = parseBody(environmentSchema, await readJson(c));

    try {
      return c.json(
        await store.create(toInput(payload)),
        201,
      );
    } catch (error) {
      throw duplicateError(error, "key", payload.key, "An environment with this key exists");
    }
  });

  routes.patch("/:environmentId", guard, async (c) => {
    const environmentId = c.req.param("environmentId");
    const existing = await store.get(environmentId);
    if (!existing) {
      throw new HTTPException(404, { message: "Environment does not exist" });
    }

    const patch = parseBody(environmentSchema.partial(), await readJson(c));
    const merged = parseBody(environmentSchema, {
      key: patch.key ?? existing.key,
      name: patch.name ?? existing.name,
      description:
        patch.description === undefined ? existing.description : patch.description,
      isDefault: patch.isDefault ?? existing.isDefault,
    });

    try {
      const updated = await store.update(existing.id, toInput(merged));
      return c.json(updated!);
    } catch (error) {
      throw duplicateError(error, "key", merged.key, "An environment with this key exists");
    }
  });

  routes.delete("/:environmentId", guard, async (c) => {
    const environmentId = c.req.param("environmentId");
    const existing = await store.get(environmentId);
    if (!existing) {
      throw new HTTPException(404, { message: "Environment does not exist" });
    }
    if (existing.isDefault) {
      throw new HTTPException(409, {
        message: "The default environment cannot be deleted.",
      });
    }
    if (!(await store.delete(existing.id))) {
      throw new HTTPException(404, { message: "Environment does not exist" });
    }
    return c.json({ ok: true });
  });

  return routes;
}

function toInput(value: z.infer<typeof environmentSchema>): EnvironmentInput {
  return {
    key: value.key,
    name: value.name,
    description: value.description,
    isDefault: value.isDefault,
  };
}
