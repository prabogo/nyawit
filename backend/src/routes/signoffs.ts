import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireAuth, requireHumanSession } from "../middleware/auth";
import { parseBody, readJson } from "../lib/route-helpers";
import { signoffSchema } from "../lib/signoff-validation";
import { SignoffError, type SignoffService } from "../lib/signoff-service";
import type { AppBindings, VerifyToken } from "../types";

export function signoffRoutes(
  verifyToken: VerifyToken,
  signoffs: SignoffService,
  portalGroups: readonly string[],
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  const guard = requireAuth(verifyToken, portalGroups);
  const human = requireHumanSession(
    "Sign-off requires a human session, not an API token",
  );

  routes.post("/runs/:runId/signoff", guard, human, async (c) => {
    const payload = parseBody(signoffSchema, await readJson(c));

    try {
      const signoff = await signoffs.createForRun(
        c.req.param("runId"),
        c.get("user"),
        payload,
      );
      return c.json({ ...signoff, verified: signoffs.verify(signoff) }, 201);
    } catch (error) {
      throw toHttp(error);
    }
  });

  routes.get("/signoffs", guard, async (c) => {
    const target = c.req.query("target");
    let targetType = c.req.query("targetType") ?? null;
    let targetId = c.req.query("targetId") ?? null;

    if (target) {
      const [type, ...rest] = target.split(":");
      targetType = type ?? null;
      targetId = rest.join(":") || null;
    }

    const list = await signoffs.list({
      targetType,
      targetId,
      decision: c.req.query("decision") ?? null,
      limit: c.req.query("limit") ? Number(c.req.query("limit")) : null,
    });
    return c.json({ signoffs: list });
  });

  routes.get("/signoffs/:signoffId", guard, async (c) => {
    const signoff = await signoffs.get(c.req.param("signoffId"));
    if (!signoff) {
      throw new HTTPException(404, { message: "Sign-off does not exist" });
    }
    return c.json({ ...signoff, verified: signoffs.verify(signoff) });
  });

  routes.post("/signoffs/:signoffId/supersede", guard, human, async (c) => {
    const payload = parseBody(signoffSchema, await readJson(c));

    try {
      const signoff = await signoffs.supersede(
        c.req.param("signoffId"),
        c.get("user"),
        payload,
      );
      return c.json({ ...signoff, verified: signoffs.verify(signoff) }, 201);
    } catch (error) {
      throw toHttp(error);
    }
  });

  return routes;
}

function toHttp(error: unknown): HTTPException {
  if (error instanceof SignoffError) {
    return new HTTPException(error.status as 400, { message: error.message });
  }
  if (error instanceof HTTPException) {
    return error;
  }
  throw error;
}
