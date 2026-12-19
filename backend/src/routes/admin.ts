import { Hono } from "hono";

import { requireAuth } from "../middleware/auth";
import type { AppBindings, VerifyToken } from "../types";

export function adminRoutes(verifyToken: VerifyToken, portalGroups: readonly string[]) {
  const routes = new Hono<AppBindings>();

  routes.get("/ping", requireAuth(verifyToken, portalGroups), (c) => {
    const user = c.get("user");

    return c.json({ status: "pong", subject: user.subject, groups: user.groups });
  });

  return routes;
}
