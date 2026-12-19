import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireAuth } from "../middleware/auth";
import {
  actor,
  duplicateError,
  hideEnv,
  parseBody,
  readJson,
  readOptionalJson,
} from "../lib/route-helpers";
import {
  E2E_FLOW_RUN_STATUSES,
  E2E_FLOW_RUN_STATUS_LABELS,
  E2E_FLOW_STEP_KINDS,
  E2E_FLOW_STEP_KIND_LABELS,
  E2E_FLOW_STEP_RUN_STATUSES,
  E2E_FLOW_STEP_RUN_STATUS_LABELS,
  summariseE2eFlowRuns,
} from "../lib/e2e-flow-model";
import type { E2eFlowStoreApi } from "../lib/e2e-flow-store";
import { STAGES, STAGE_LABELS } from "../lib/stage";
import {
  e2eFlowRunSchema,
  e2eFlowSchema,
  e2eFlowUpdateSchema,
  toE2eFlowInput,
} from "../lib/e2e-flow-validation";
import type { E2eFlowRunService } from "../lib/e2e-flow-run-service";
import type { SuiteStoreApi } from "../lib/suite-store";
import type { AppBindings, VerifyToken } from "../types";

export function e2eFlowRoutes(
  verifyToken: VerifyToken,
  store: E2eFlowStoreApi,
  runner: E2eFlowRunService,
  suiteStore: SuiteStoreApi,
  portalGroups: readonly string[],
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  const guard = requireAuth(verifyToken, portalGroups);

  routes.get("/catalog", guard, (c) =>
    c.json({
      stepKinds: E2E_FLOW_STEP_KINDS.map((value) => ({
        value,
        label: E2E_FLOW_STEP_KIND_LABELS[value],
      })),
      statuses: E2E_FLOW_RUN_STATUSES.map((value) => ({
        value,
        label: E2E_FLOW_RUN_STATUS_LABELS[value],
      })),
      stepStatuses: E2E_FLOW_STEP_RUN_STATUSES.map((value) => ({
        value,
        label: E2E_FLOW_STEP_RUN_STATUS_LABELS[value],
      })),
      stages: STAGES.map((value) => ({
        value,
        label: STAGE_LABELS[value],
      })),
    }),
  );

  routes.get("/runs", guard, async (c) => {
    const runs = await store.listRuns({
      flowId: await resolveFlowId(store, c.req.query("flow") ?? null),
      status: c.req.query("status") ?? null,
      limit: c.req.query("limit") ? Number(c.req.query("limit")) : null,
    });
    return c.json({ runs, summary: summariseE2eFlowRuns(runs) });
  });

  routes.get("/runs/:runId", guard, async (c) => {
    const run = await store.getRun(c.req.param("runId"));
    if (!run) {
      throw new HTTPException(404, { message: "E2E flow run does not exist" });
    }
    return c.json(hideEnv(run));
  });

  routes.delete("/runs/:runId", guard, async (c) => {
    if (!(await store.deleteRun(c.req.param("runId")))) {
      throw new HTTPException(404, { message: "E2E flow run does not exist" });
    }
    return c.json({ ok: true });
  });

  routes.post("/runs", guard, async (c) => {
    const payload = parseBody(e2eFlowRunSchema, await readJson(c));

    const run = await runner.run({
      flowId: payload.flowId,
      env: payload.env,
      environment: payload.environment,
      triggeredBy: actor(c),
    });

    if (!run) {
      throw new HTTPException(422, {
        message: `flowId: no E2E flow with id ${payload.flowId}`,
      });
    }

    return c.json(hideEnv(run), 201);
  });

  routes.get("/", guard, async (c) => {
    const flows = await store.listFlows({ search: c.req.query("search") ?? null });
    return c.json({ flows });
  });

  routes.post("/", guard, async (c) => {
    const payload = parseBody(e2eFlowSchema, await readJson(c));

    await assertStepsResolvable(suiteStore, payload.steps);

    try {
      return c.json(hideEnv(await store.createFlow(toE2eFlowInput(payload), actor(c))), 201);
    } catch (error) {
      throw duplicateError(error, "key", payload.key, "An E2E flow with this key exists");
    }
  });

  const candidates = async (c: { json: (body: unknown) => Response }) => {
    const [suites, specs] = await Promise.all([
      suiteStore.listSuites({}),
      suiteStore.listSpecs({}),
    ]);

    return c.json({
      suites: suites.map((suite) => ({
        id: suite.id,
        key: suite.key,
        name: suite.name,
        specCount: suite.specCount,
      })),
      specs: specs.map((spec) => ({
        id: spec.id,
        suiteId: spec.suiteId,
        name: spec.name,
        target: `${spec.suiteKey} · ${spec.path}`,
      })),
    });
  };

  routes.get("/candidates", guard, candidates);

  routes.get("/:flowId/progress", guard, (c) =>
    c.json(runner.progress(c.req.param("flowId"))),
  );

  routes.post("/:flowId/cancel", guard, async (c) => {
    const cancelled = await runner.cancel(c.req.param("flowId"));
    return c.json({ ok: true, cancelled });
  });

  routes.post("/:flowId/run", guard, async (c) => {
    const flowId = c.req.param("flowId");
    const body = await readOptionalJson(c);
    const payload = parseBody(e2eFlowRunSchema, { flowId, ...(body as object) });

    const run = await runner.run({
      flowId: payload.flowId,
      env: payload.env,
      environment: payload.environment,
      triggeredBy: actor(c),
    });

    if (!run) {
      throw new HTTPException(404, { message: "E2E flow does not exist" });
    }

    return c.json(hideEnv(run), 201);
  });

  routes.get("/:flowId", guard, async (c) => {
    const flow = await store.getFlow(c.req.param("flowId"));
    if (!flow) {
      throw new HTTPException(404, { message: "E2E flow does not exist" });
    }
    return c.json(hideEnv(flow));
  });

  routes.get("/:flowId/candidates", guard, candidates);

  routes.put("/:flowId", guard, async (c) => {
    const flowId = c.req.param("flowId");
    const existing = await store.getFlow(flowId);
    if (!existing) {
      throw new HTTPException(404, { message: "E2E flow does not exist" });
    }

    const patch = parseBody(e2eFlowUpdateSchema, await readJson(c));

    const steps =
      patch.steps ??
      existing.steps.map((step) => ({
        kind: step.kind,
        specId: step.specId,
        nameOverride: step.nameOverride,
        delaySeconds: step.delaySeconds,
        metadata: step.metadata,
      }));

    const merged = parseBody(e2eFlowSchema, {
      key: patch.key ?? existing.key,
      name: patch.name ?? existing.name,
      description: patch.description === undefined ? existing.description : patch.description,
      stage: patch.stage ?? existing.stage,
      env: patch.env ?? existing.env,
      envByEnvironment: patch.envByEnvironment ?? existing.envByEnvironment,
      metadata: patch.metadata ?? existing.metadata,
      steps,
    });

    await assertStepsResolvable(suiteStore, merged.steps);

    try {
      const updated = await store.replaceFlow(
        existing.id,
        toE2eFlowInput(merged),
        actor(c),
      );
      return c.json(hideEnv(updated!));
    } catch (error) {
      throw duplicateError(error, "key", merged.key, "An E2E flow with this key exists");
    }
  });

  routes.delete("/:flowId", guard, async (c) => {
    if (!(await store.deleteFlow(c.req.param("flowId")))) {
      throw new HTTPException(404, { message: "E2E flow does not exist" });
    }
    return c.json({ ok: true });
  });

  return routes;
}

async function resolveFlowId(
  store: E2eFlowStoreApi,
  value: string | null,
): Promise<string | null> {
  const raw = value?.trim();
  if (!raw) {
    return null;
  }

  const flow = await store.getFlow(raw);
  return flow?.id ?? raw;
}

async function assertStepsResolvable(
  suiteStore: SuiteStoreApi,
  steps: readonly {
    kind: string;
    specId: string | null;
  }[],
): Promise<void> {
  for (const [index, step] of steps.entries()) {
    if (step.kind === "spec" && step.specId) {
      if (!(await suiteStore.getSpec(step.specId))) {
        throw new HTTPException(422, {
          message: `steps.${index}.specId: no spec with id ${step.specId}`,
        });
      }
    }
  }
}
