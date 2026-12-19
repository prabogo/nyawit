import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireAuth } from "../middleware/auth";
import {
  actor,
  parseBody,
  readJson,
  readOptionalJson,
} from "../lib/route-helpers";
import {
  runTestCycleStageSchema,
  startTestCycleSchema,
} from "../lib/test-cycle-validation";
import {
  TestCycleError,
  type TestCycleService,
} from "../lib/test-cycle-service";
import type { AppBindings, VerifyToken } from "../types";

export function testCycleRoutes(
  verifyToken: VerifyToken,
  cycles: TestCycleService,
  portalGroups: readonly string[],
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  const guard = requireAuth(verifyToken, portalGroups);

  routes.get("/specs/:specId/test-cycles", guard, async (c) => {
    const specId = c.req.param("specId");
    const list = await cycles.list({
      specId,
      status: c.req.query("status") ?? null,
      limit: c.req.query("limit") ? Number(c.req.query("limit")) : null,
    });
    return c.json({ cycles: list });
  });

  routes.post("/specs/:specId/test-cycles", guard, async (c) => {
    const payload = parseBody(startTestCycleSchema, await readOptionalJson(c));

    try {
      const result = await cycles.start({
        specId: c.req.param("specId"),
        createdBy: actor(c),
        metadata: payload.metadata,
      });
      return c.json(result, 201);
    } catch (error) {
      throw toHttp(error);
    }
  });

  routes.get("/specs/:specId/test-cycle", guard, async (c) => {
    const specId = c.req.param("specId");
    const status = await cycles.statusForSpec(specId);
    return c.json({ specId, ...status });
  });

  routes.get("/test-cycles", guard, async (c) => {
    const spec = c.req.query("spec") ?? null;
    const list = await cycles.list({
      specId: spec,
      status: c.req.query("status") ?? null,
      limit: c.req.query("limit") ? Number(c.req.query("limit")) : null,
    });
    return c.json({ cycles: list });
  });

  routes.get("/test-cycles/:cycleId", guard, async (c) => {
    const cycle = await cycles.get(c.req.param("cycleId"));
    if (!cycle) {
      throw new HTTPException(404, { message: "Test cycle does not exist" });
    }
    return c.json(cycle);
  });

  routes.post("/test-cycles/:cycleId/run", guard, async (c) => {
    const payload = parseBody(runTestCycleStageSchema, await readJson(c));

    try {
      const result = await cycles.runStage({
        cycleId: c.req.param("cycleId"),
        stage: payload.stage,
        env: payload.env,
        environment: payload.environment ?? null,
        baseUrl: payload.baseUrl ?? null,
        triggeredBy: actor(c),
      });
      return c.json(result, 201);
    } catch (error) {
      throw toHttp(error);
    }
  });

  routes.post("/test-cycles/:cycleId/abandon", guard, async (c) => {
    try {
      return c.json(await cycles.abandon(c.req.param("cycleId")));
    } catch (error) {
      throw toHttp(error);
    }
  });

  return routes;
}

function toHttp(error: unknown): HTTPException {
  if (error instanceof TestCycleError) {
    return new HTTPException(error.status as 400, { message: error.message });
  }
  if (error instanceof HTTPException) {
    return error;
  }
  throw error;
}
