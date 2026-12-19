import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

import { isPortalMember } from "../lib/groups";
import type { AppBindings, AuthError, VerifyToken } from "../types";

export function requireHumanSession(message: string): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    if (c.get("user").authMethod === "api_token") {
      throw new HTTPException(403, {
        message,
        cause: { reason: "api_token_not_allowed" },
      });
    }
    await next();
  };
}

export function requireAuth(
  verifyToken: VerifyToken,
  requiredGroups: readonly string[] = [],
): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    const header = c.req.header("authorization");
    if (!header) {
      throw new HTTPException(401, {
        message: "Missing Authorization header",
        cause: { reason: "missing_token" },
      });
    }

    const [scheme, token] = header.split(" ");
    if (!token || scheme?.toLowerCase() !== "bearer") {
      throw new HTTPException(401, {
        message: "Authorization header must use the Bearer scheme",
        cause: { reason: "malformed_token" },
      });
    }

    let user: Awaited<ReturnType<VerifyToken>>;
    try {
      user = await verifyToken(token);
    } catch (error) {
      const reason = (error as AuthError).reason ?? "invalid_token";
      throw new HTTPException(401, {
        message: error instanceof Error ? error.message : "Invalid token",
        cause: { reason },
      });
    }

    const member =
      user.portalMember === true || isPortalMember(user.groups, requiredGroups);
    if (requiredGroups.length > 0 && !member) {
      throw new HTTPException(403, {
        message: `This portal requires membership of: ${requiredGroups.join(", ")}`,
        cause: { reason: "not_a_portal_member" },
      });
    }

    c.set("user", user);

    await next();
  };
}
