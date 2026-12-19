import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import type { AppBindings, AuthenticatedUser, VerifyToken } from "../src/types";

export const coverageUser: AuthenticatedUser = {
  subject: "user-1",
  username: "alice",
  email: "alice@example.com",
  name: "Alice",
  groups: ["admins"],
  claims: { sub: "user-1", email: "alice@example.com" },
  authMethod: "oidc",
  portalMember: true,
};

export const minimalUser: AuthenticatedUser = {
  subject: "user-min",
  groups: ["admins"],
  claims: { sub: "user-min" },
};

export function tokenFor(
  user: AuthenticatedUser = coverageUser,
  lookup?: (token: string) => AuthenticatedUser | undefined,
): VerifyToken {
  return async (token: string) => {
    if (lookup) {
      const found = lookup(token);
      if (found) return found;
    }
    return user;
  };
}

export const authHeaders = { authorization: "Bearer test-token" };

export function jsonHeaders(extra: Record<string, string> = {}) {
  return {
    ...authHeaders,
    "content-type": "application/json",
    ...extra,
  };
}

export function mountRoutes(routes: Hono<AppBindings>) {
  const app = new Hono<AppBindings>();
  app.route("/", routes);
  app.onError((error, c) => {
    if (error instanceof HTTPException) {
      return c.json({ message: error.message }, error.status);
    }
    return c.json(
      { message: error instanceof Error ? error.message : "Internal Server Error" },
      500,
    );
  });
  return app;
}

