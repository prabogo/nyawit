import { Hono } from "hono";

import type { AppBindings } from "../types";
import type { VerifyToken } from "../types";
import { requireAuth } from "../middleware/auth";
import { problem } from "../lib/problem";

export function meRoutes(verifyToken: VerifyToken, portalGroups: readonly string[]) {
  const routes = new Hono<AppBindings>();
  const guard = requireAuth(verifyToken, portalGroups);

  routes.get("/me", guard, (c) => {
    const user = c.get("user");
    return c.json({
      subject: user.subject,
      username: user.username ?? null,
      email: user.email ?? null,
      name: user.name ?? null,
      groups: user.groups,
    });
  });

  routes.get("/me/claims", guard, (c) => {
    if (process.env.NODE_ENV === "production") {
      return c.json(problem(404, "Not Found"), 404);
    }
    return c.json(c.get("user").claims);
  });

  return routes;
}
