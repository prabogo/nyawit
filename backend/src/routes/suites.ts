import { Hono, type Context } from "hono";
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
  BROWSERS,
  RUN_STATUSES,
  RUN_STATUS_LABELS,
  summariseRuns,
  specPathFromName,
  toPascalCase,
} from "../lib/suite-model";
import type { SuiteStoreApi } from "../lib/suite-store";
import { STAGES, STAGE_LABELS } from "../lib/stage";
import {
  suiteSchema,
  suiteUpdateSchema,
  runSchema,
  specSchema,
  specUpdateSchema,
  quarantineSchema,
  toSuiteInput,
  toSpecInput,
} from "../lib/suite-validation";
import {
  computeFlakeSummary,
  normaliseFlakeWindow,
} from "../lib/flake-model";
import type { RunService } from "../lib/run-service";
import {
  blueprintCreateSchema,
  blueprintSchema,
  blueprintTest,
} from "../lib/spec-blueprint-validation";
import {
  assetIdsInMetadata,
  assetIdsInTest,
  envRefsInTest,
} from "../lib/spec-blueprint-model";
import { generateSpecSource } from "../lib/spec-blueprint-generator";
import type { ContractService } from "../lib/contract-service";
import { selectorContractViolation } from "../lib/contract-selectors";
import { operationSubject } from "../lib/contract-model";
import type { AppBindings, VerifyToken } from "../types";

export function suiteRoutes(
  verifyToken: VerifyToken,
  store: SuiteStoreApi,
  runner: RunService,
  portalGroups: readonly string[],
  contracts?: ContractService,
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  const guard = requireAuth(verifyToken, portalGroups);

  const operationFor = (test: { type: string; method?: string; url?: string }, name: string): string | null => {
    if (test.type === "graphql") {
      return `op:${toPascalCase(name)}`;
    }
    if (test.type === "api" && typeof test.method === "string" && typeof test.url === "string") {
      const raw = test.url;
      let path = raw.startsWith("/") ? raw : null;
      if (!path && /^https?:\/\//i.test(raw)) {
        try {
          path = new URL(raw).pathname;
        } catch {
          path = null;
        }
      }
      return path ? operationSubject(test.method, path.split("?")[0] ?? path) : null;
    }
    return null;
  };

  routes.get("/catalog", guard, (c) =>
    c.json({
      statuses: RUN_STATUSES.map((value) => ({
        value,
        label: RUN_STATUS_LABELS[value],
      })),
      browsers: BROWSERS.map((value) => ({ value, label: value })),
      stages: STAGES.map((value) => ({
        value,
        label: STAGE_LABELS[value],
      })),
    }),
  );

  routes.get("/runner/status", guard, (c) =>
    c.json({
      runnerConfigured: runner.runnerKind !== "none",
      runnerKind: runner.runnerKind,
      liveViewUrl: runner.liveViewUrl ?? null,
    }),
  );

  routes.get("/suites", guard, async (c) => {
    const suites = await store.listSuites({ search: c.req.query("search") ?? null });
    return c.json({ suites: suites.map(hideEnv) });
  });

  routes.post("/suites", guard, async (c) => {
    const payload = parseBody(suiteSchema, await readJson(c));

    try {
      return c.json(hideEnv(await store.createSuite(toSuiteInput(payload), actor(c))), 201);
    } catch (error) {
      throw duplicateError(error, "key", payload.key, "A suite with this key exists");
    }
  });

  routes.get("/suites/:suiteId", guard, async (c) => {
    const suiteId = c.req.param("suiteId");
    const suite = await store.getSuite(suiteId);
    if (!suite) {
      throw new HTTPException(404, { message: "Suite does not exist" });
    }

    const specs = await store.listSpecs({ suiteId: suite.id });
    return c.json({ suite: hideEnv(suite), specs: specs.map((spec) => hideEnv(spec)) });
  });

  routes.put("/suites/:suiteId", guard, async (c) => {
    const suiteId = c.req.param("suiteId");
    const existing = await store.getSuite(suiteId);
    if (!existing) {
      throw new HTTPException(404, { message: "Suite does not exist" });
    }

    const patch = parseBody(suiteUpdateSchema, await readJson(c));
    const merged = parseBody(suiteSchema, {
      key: patch.key ?? existing.key,
      name: patch.name ?? existing.name,
      baseUrl: patch.baseUrl === undefined ? existing.baseUrl : patch.baseUrl,
      baseUrlByEnvironment:
        patch.baseUrlByEnvironment ?? existing.baseUrlByEnvironment,
      env: patch.env ?? existing.env,
      envByEnvironment: patch.envByEnvironment ?? existing.envByEnvironment,
      browser: patch.browser === undefined ? existing.browser : patch.browser,
      specPattern: patch.specPattern ?? existing.specPattern,
      description: patch.description === undefined ? existing.description : patch.description,
      metadata: patch.metadata ?? existing.metadata,
    });

    try {
      const updated = await store.replaceSuite(
        existing.id,
        toSuiteInput(merged),
        actor(c),
      );
      return c.json(hideEnv(updated!));
    } catch (error) {
      throw duplicateError(error, "key", merged.key, "A suite with this key exists");
    }
  });

  routes.delete("/suites/:suiteId", guard, async (c) => {
    if (!(await store.deleteSuite(c.req.param("suiteId")))) {
      throw new HTTPException(404, { message: "Suite does not exist" });
    }
    return c.json({ ok: true });
  });

  routes.get("/specs", guard, async (c) => {
    const specs = await store.listSpecs({
      suiteId: await resolveSuiteId(store, c.req.query("suite") ?? null),
      search: c.req.query("search") ?? null,
      status: c.req.query("status") ?? null,
      flakeWindow: queryFlakeWindow(c),
      quarantined: queryBoolean(c.req.query("quarantined")),
    });
    return c.json({ specs });
  });

  routes.post("/specs", guard, async (c) => {
    const payload = parseBody(specSchema, await readJson(c));

    await assertSuiteExists(store, payload.suiteId);

    try {
      const created = await store.createSpec(toSpecInput(payload), actor(c));
      await store.syncSpecAssets?.(created.id, assetIdsInMetadata(payload.metadata));
      return c.json(hideEnv(created), 201);
    } catch (error) {
      throw duplicateError(
        error,
        "path",
        payload.path,
        "A spec already exists at this path in the suite",
      );
    }
  });

  routes.get("/specs/:specId", guard, async (c) => {
    const spec = await store.getSpec(c.req.param("specId"));
    if (!spec) {
      throw new HTTPException(404, { message: "Spec does not exist" });
    }
    return c.json(hideEnv(spec));
  });

  routes.post("/specs/blueprint", guard, async (c) => {
    const payload = parseBody(blueprintCreateSchema, await readJson(c));

    const suite = await store.getSuite(payload.suiteId);
    if (!suite) {
      throw new HTTPException(422, {
        message: `suiteId: no suite with id ${payload.suiteId}`,
      });
    }

    const test = blueprintTest(payload);
    const available = new Set([
      ...Object.keys(suite.env),
      ...Object.values(suite.envByEnvironment ?? {}).flatMap((env) => Object.keys(env)),
    ]);
    const missing = envRefsInTest(test).filter((key) => !available.has(key));
    if (missing.length > 0) {
      const names = missing.map((key) => `$${key}`).join(", ");
      throw new HTTPException(422, {
        message: `test: ${names} is not set in the suite env`,
      });
    }

    const name = toPascalCase(payload.name);
    const path = specPathFromName(payload.name);
    const content = generateSpecSource({ name, test, specPath: path });

    try {
      const created = await store.createSpec(
        toSpecInput({
          suiteId: payload.suiteId,
          path,
          name,
          description: payload.description,
          content,
          env: {},
          metadata: {
            builder: test.type,
            ...(operationFor(test, name) ? { operation: operationFor(test, name) } : {}),
            ...(test.type === "ui-scenario" ? { scenario: test.steps } : {}),
            ...(assetIdsInTest(test).length > 0
              ? { assets: assetIdsInTest(test) }
              : {}),
          },
        }),
        actor(c),
      );
      await store.syncSpecAssets?.(created.id, assetIdsInTest(test));
      return c.json(hideEnv(created), 201);
    } catch (error) {
      throw duplicateError(
        error,
        "path",
        path,
        "A spec already exists at this path in the suite",
      );
    }
  });

  routes.patch("/specs/:specId", guard, async (c) => {
    const specId = c.req.param("specId");
    const existing = await store.getSpec(specId);
    if (!existing) {
      throw new HTTPException(404, { message: "Spec does not exist" });
    }

    const patch = parseBody(specUpdateSchema, await readJson(c));
    const merged = parseBody(specSchema, {
      suiteId: patch.suiteId ?? existing.suiteId,
      path: patch.path ?? existing.path,
      name: patch.name === undefined ? existing.name : patch.name,
      description: patch.description === undefined ? existing.description : patch.description,
      stage: patch.stage ?? existing.stage,
      content: patch.content ?? existing.content,
      env: patch.env ?? existing.env,
      envByEnvironment: patch.envByEnvironment ?? existing.envByEnvironment,
      metadata: patch.metadata ?? existing.metadata,
    });

    if (merged.suiteId !== existing.suiteId) {
      await assertSuiteExists(store, merged.suiteId);
    }

    const selectorError = await selectorContractViolation(
      contracts,
      existing.id,
      merged.metadata,
    );
    if (selectorError) {
      throw new HTTPException(422, { message: selectorError });
    }

    try {
      let updated = await store.replaceSpec(
        specId,
        toSpecInput(merged),
        actor(c),
      );
      await store.syncSpecAssets?.(specId, assetIdsInMetadata(merged.metadata));
      if (
        patch.quarantined !== undefined ||
        patch.quarantineReason !== undefined
      ) {
        const quarantined = patch.quarantined ?? existing.quarantined ?? false;
        await store.setSpecQuarantine?.(
          specId,
          {
            quarantined,
            reason:
              patch.quarantineReason === undefined
                ? existing.quarantineReason
                : patch.quarantineReason,
          },
          actor(c),
        );
        updated = await store.getSpec(specId);
      }
      return c.json(hideEnv(updated!));
    } catch (error) {
      throw duplicateError(error, "path", merged.path, "A spec already exists at this path");
    }
  });

  const quarantineHandler = async (c: Context<AppBindings>) => {
    const specId = c.req.param("specId") ?? "";
    const existing = await store.getSpec(specId);
    if (!existing) {
      throw new HTTPException(404, { message: "Spec does not exist" });
    }

    const payload = parseBody(quarantineSchema, await readJson(c));
    const applied = await store.setSpecQuarantine?.(
      specId,
      payload,
      actor(c),
    );
    if (applied === false) {
      throw new HTTPException(404, { message: "Spec does not exist" });
    }
    const updated = await store.getSpec(specId);
    return c.json(hideEnv(updated!));
  };

  routes.patch("/specs/:specId/quarantine", guard, quarantineHandler);
  routes.post("/specs/:specId/quarantine", guard, quarantineHandler);

  routes.delete("/specs/:specId/quarantine", guard, async (c) => {
    const specId = c.req.param("specId");
    const existing = await store.getSpec(specId);
    if (!existing) {
      throw new HTTPException(404, { message: "Spec does not exist" });
    }
    const applied = await store.setSpecQuarantine?.(
      specId,
      { quarantined: false, reason: null },
      actor(c),
    );
    if (applied === false) {
      throw new HTTPException(404, { message: "Spec does not exist" });
    }
    const updated = await store.getSpec(specId);
    return c.json(hideEnv(updated!));
  });

  routes.get("/specs/:specId/flake", guard, async (c) => {
    const specId = c.req.param("specId");
    const spec = await store.getSpec(specId);
    if (!spec) {
      throw new HTTPException(404, { message: "Spec does not exist" });
    }

    const window = normaliseFlakeWindow(queryFlakeWindow(c));
    const runs = await store.listRuns({
      specId,
      limit: Math.max(window * 4, 100),
    });
    const decided = runs.filter(
      (run) => run.status === "passed" || run.status === "failed",
    );
    const summary = computeFlakeSummary(decided, { window });

    return c.json({
      specId,
      ...summary,
      runs: decided.slice(0, window),
    });
  });

  routes.patch("/specs/:specId/scenario", guard, async (c) => {
    const specId = c.req.param("specId");
    const existing = await store.getSpec(specId);
    if (!existing) {
      throw new HTTPException(404, { message: "Spec does not exist" });
    }

    const body = (await readJson(c)) as Record<string, unknown>;
    const payload = parseBody(blueprintSchema, {
      ...body,
      suiteId: existing.suiteId,
    });
    const test = blueprintTest(payload);
    if (test.type !== "ui-scenario") {
      throw new HTTPException(422, { message: "Only UI scenarios can be edited here" });
    }

    const name = toPascalCase(payload.name);
    const path = specPathFromName(payload.name);
    const assets = assetIdsInTest(test);
    const content = generateSpecSource({ name, test, specPath: path });

    try {
      const updated = await store.replaceSpec(
        specId,
        toSpecInput({
          suiteId: existing.suiteId,
          path,
          name,
          description: payload.description,
          stage: existing.stage,
          content,
          env: payload.env,
          metadata: {
            builder: "ui-scenario",
            scenario: test.steps,
            ...(assets.length > 0 ? { assets } : {}),
          },
        }),
        actor(c),
      );
      await store.syncSpecAssets?.(specId, assets);
      return c.json(hideEnv(updated!));
    } catch (error) {
      throw duplicateError(error, "path", path, "A spec already exists at this path");
    }
  });

  routes.delete("/specs/:specId", guard, async (c) => {
    if (!(await store.deleteSpec(c.req.param("specId")))) {
      throw new HTTPException(404, { message: "Spec does not exist" });
    }
    return c.json({ ok: true });
  });

  routes.get("/specs/:specId/versions/:version", guard, async (c) => {
    const version = Number(c.req.param("version"));
    if (!Number.isInteger(version) || version < 1) {
      throw new HTTPException(422, { message: "version: expected a positive integer" });
    }

    const found = await store.getSpecVersion(c.req.param("specId"), version);
    if (!found) {
      throw new HTTPException(404, { message: "Spec version does not exist" });
    }
    return c.json(found);
  });

  routes.post("/specs/:specId/run", guard, async (c) => {
    const specId = c.req.param("specId");

    const body = await readOptionalJson(c);
    const payload = parseBody(runSchema, { specId, ...(body as object) });

    const run = await runner.run({
      specId: payload.specId,
      env: payload.env,
      environment: payload.environment,
      browser: payload.browser,
      baseUrl: payload.baseUrl,
      triggeredBy: actor(c),
    });

    if (!run) {
      throw new HTTPException(404, { message: "Spec does not exist" });
    }

    return c.json(hideEnv(run), 201);
  });

  routes.post("/specs/:specId/cancel", guard, async (c) => {
    const cancelled = await runner.cancel(c.req.param("specId"));
    return c.json({ ok: true, cancelled });
  });

  routes.post("/runs", guard, async (c) => {
    const payload = parseBody(runSchema, await readJson(c));

    const run = await runner.run({
      specId: payload.specId,
      env: payload.env,
      environment: payload.environment,
      browser: payload.browser,
      baseUrl: payload.baseUrl,
      triggeredBy: actor(c),
    });

    if (!run) {
      throw new HTTPException(422, {
        message: `specId: no spec with id ${payload.specId}`,
      });
    }

    return c.json(hideEnv(run), 201);
  });

  routes.get("/runs", guard, async (c) => {
    const runs = await store.listRuns({
      specId: c.req.query("spec") ?? null,
      suiteId: await resolveSuiteId(store, c.req.query("suite") ?? null),
      status: c.req.query("status") ?? null,
      limit: c.req.query("limit") ? Number(c.req.query("limit")) : null,
    });
    return c.json({ runs, summary: summariseRuns(runs) });
  });

  routes.get("/runs/:runId", guard, async (c) => {
    const run = await store.getRun(c.req.param("runId"));
    if (!run) {
      throw new HTTPException(404, { message: "Run does not exist" });
    }
    return c.json(hideEnv(run));
  });

  routes.get("/runs/:runId/screenshots/:screenshotId", guard, async (c) => {
    const screenshot = await store.getRunScreenshot(
      c.req.param("runId"),
      c.req.param("screenshotId"),
    );
    if (!screenshot) {
      throw new HTTPException(404, { message: "Screenshot does not exist" });
    }

    const bytes = Buffer.from(screenshot.dataBase64, "base64");
    return new Response(bytes, {
      status: 200,
      headers: {
        "content-type": screenshot.contentType,
        "content-length": String(bytes.byteLength),
        "cache-control": "private, max-age=3600",
      },
    });
  });

  routes.get("/runs/:runId/traces/:traceId", guard, async (c) => {
    const trace = await store.getRunTrace(
      c.req.param("runId"),
      c.req.param("traceId"),
    );
    if (!trace) {
      throw new HTTPException(404, { message: "Trace does not exist" });
    }

    const bytes = Buffer.from(trace.dataBase64, "base64");
    return new Response(bytes, {
      status: 200,
      headers: {
        "content-type": trace.contentType,
        "content-length": String(bytes.byteLength),
        "content-disposition": `inline; filename="${trace.fileName.replace(/["\\\\]/g, "_")}"`,
        "cache-control": "private, max-age=3600",
      },
    });
  });

  routes.delete("/runs/:runId", guard, async (c) => {
    const runId = c.req.param("runId");
    if (await store.runHasSignoff(runId)) {
      throw new HTTPException(409, {
        message: "This run has a sign-off and cannot be deleted.",
      });
    }
    if (!(await store.deleteRun(runId))) {
      throw new HTTPException(404, { message: "Run does not exist" });
    }
    return c.json({ ok: true });
  });

  return routes;
}

function queryBoolean(raw: string | undefined): boolean | null {
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  return null;
}

function queryFlakeWindow(c: {
  req: { query: (name: string) => string | undefined };
}): number | null {
  const raw =
    c.req.query("window") ??
    c.req.query("flakeWindow") ??
    c.req.query("n");
  if (!raw) {
    return null;
  }
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
}

async function resolveSuiteId(
  store: SuiteStoreApi,
  value: string | null,
): Promise<string | null> {
  const raw = value?.trim();
  if (!raw) {
    return null;
  }

  const suite = await store.getSuite(raw);
  return suite?.id ?? raw;
}

async function assertSuiteExists(
  store: SuiteStoreApi,
  suiteId: string,
): Promise<void> {
  const suite = await store.getSuite(suiteId);
  if (!suite) {
    throw new HTTPException(422, {
      message: `suiteId: no suite with id ${suiteId}`,
    });
  }
}
