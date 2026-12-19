import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { requireAuth, requireHumanSession } from "../middleware/auth";
import { parseBody, readJson } from "../lib/route-helpers";
import type { ApiTokenStoreApi } from "../lib/api-token-store";
import type { AppBindings, VerifyToken } from "../types";


const createTokenSchema = z.object({
  name: z.string().trim().min(1, "Give the token a name").max(80),
});

export function apiTokenRoutes(
  verifyToken: VerifyToken,
  store: Pick<ApiTokenStoreApi, "listTokens" | "createToken" | "revokeToken">,
  portalGroups: readonly string[],
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  const guard = requireAuth(verifyToken, portalGroups);

  const human = requireHumanSession(
    "Token management requires a browser session, not an API token",
  );

  routes.get("/tokens", guard, human, async (c) => {
    return c.json({ tokens: await store.listTokens() });
  });

  routes.post("/tokens", guard, human, async (c) => {
    const payload = parseBody(createTokenSchema, await readJson(c));
    const user = c.get("user");
    const created = await store.createToken({
      name: payload.name,
      ownerSubject: user.subject,
      ownerUsername: user.username ?? null,
      createdBy: user.subject,
    });
    return c.json(created, 201);
  });

  routes.delete("/tokens/:tokenId", guard, human, async (c) => {
    if (!(await store.revokeToken(c.req.param("tokenId")))) {
      throw new HTTPException(404, { message: "API token does not exist" });
    }
    return c.json({ ok: true });
  });

  return routes;
}
