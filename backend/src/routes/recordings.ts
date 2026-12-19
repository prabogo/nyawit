import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { requireAuth } from "../middleware/auth";
import { actor, parseBody, readJson } from "../lib/route-helpers";
import {
  blueprintSchema,
  blueprintTest,
} from "../lib/spec-blueprint-validation";
import { createScenarioSpec } from "../lib/spec-creation";
import type { SuiteStoreApi } from "../lib/suite-store";
import type { RecordingRunner, RecordedStep } from "../lib/recording";
import type { AppBindings, AuthenticatedUser, VerifyToken } from "../types";

type Session = {
  id: string;
  runnerSessionId: string;
  owner: string;
  suiteId: string;
  startedAt: string;
  steps: RecordedStep[];
  stopped: boolean;
};

export type RecordingAsset = { fileName: string; dataBase64: string };

export function recordingRoutes(
  verifyToken: VerifyToken,
  portalGroups: readonly string[],
  store: SuiteStoreApi,
  recorder: RecordingRunner | null,
  options: {
    enabled: boolean;
    viewerUrl: string | null;
    readAsset: (assetId: string) => Promise<RecordingAsset | null>;
  },
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  const guard = requireAuth(verifyToken, portalGroups);
  const sessions = new Map<string, Session>();

  function sessionFor(c: { get: (key: "user") => AuthenticatedUser }, id: string): Session {
    const session = sessions.get(id);
    if (!session) {
      throw new HTTPException(404, { message: "Recording session does not exist" });
    }
    if (session.owner !== c.get("user").subject) {
      throw new HTTPException(403, { message: "This recording belongs to another user" });
    }
    return session;
  }

  routes.get("/recordings", guard, (c) =>
    c.json({
      enabled: options.enabled && recorder !== null,
      viewerUrl: options.viewerUrl,
      sessions: [...sessions.values()].map((session) => ({
        id: session.id,
        suiteId: session.suiteId,
        startedAt: session.startedAt,
        steps: session.steps.length,
        stopped: session.stopped,
      })),
    }),
  );

  routes.post("/recordings", guard, async (c) => {
    if (!options.enabled || !recorder) {
      throw new HTTPException(503, {
        message: "Recording is not available: configure a runner with live view",
      });
    }

    const payload = parseBody(startSchema, await readJson(c));
    const suite = await store.getSuite(payload.suiteId);
    if (!suite) {
      throw new HTTPException(422, {
        message: `suiteId: no suite with id ${payload.suiteId}`,
      });
    }

    const url = new URL(payload.url);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new HTTPException(422, { message: "url: only http(s) URLs can be recorded" });
    }

    const started = await recorder.start({
      url: url.toString(),
      browser: payload.browser ?? suite.browser,
    });
    if (!started.ok) {
      throw new HTTPException(started.status as 409 | 422 | 503, {
        message: started.error,
      });
    }

    const id = `rec_${crypto.randomUUID()}`;
    const session: Session = {
      id,
      runnerSessionId: started.value.sessionId,
      owner: c.get("user").subject,
      suiteId: payload.suiteId,
      startedAt: new Date().toISOString(),
      steps: [],
      stopped: false,
    };
    sessions.set(id, session);

    return c.json(
      {
        id,
        viewerUrl: options.viewerUrl,
        suiteId: session.suiteId,
        startedAt: session.startedAt,
      },
      201,
    );
  });

  routes.get("/recordings/:id", guard, async (c) => {
    const session = sessionFor(c, c.req.param("id"));

    if (session.stopped) {
      return c.json({
        steps: session.steps,
        pendingFileChooser: false,
        done: true,
      });
    }

    const since = Number(c.req.query("since") ?? 0);
    const events = await recorder!.events(Number.isFinite(since) ? Math.max(0, since) : 0);
    if (!events.ok) {
      throw new HTTPException(events.status as 502 | 409, { message: events.error });
    }
    return c.json(events.value);
  });

  routes.post("/recordings/:id/stop", guard, async (c) => {
    const session = sessionFor(c, c.req.param("id"));

    const result = await recorder!.stop();
    if (!result.ok) {
      throw new HTTPException(result.status as 502 | 409, { message: result.error });
    }
    session.steps = result.value.steps;
    session.stopped = true;
    return c.json({ steps: session.steps, done: true });
  });

  routes.post("/recordings/:id/file", guard, async (c) => {
    sessionFor(c, c.req.param("id"));

    const payload = parseBody(fileSchema, await readJson(c));
    const asset = await options.readAsset(payload.assetId);
    if (!asset) {
      throw new HTTPException(404, { message: "Asset does not exist" });
    }

    const result = await recorder!.setFile({
      assetId: payload.assetId,
      fileName: asset.fileName,
      dataBase64: asset.dataBase64,
    });
    if (!result.ok) {
      throw new HTTPException(result.status as 422 | 409, { message: result.error });
    }
    return c.json({ ok: true });
  });

  routes.post("/recordings/:id/save", guard, async (c) => {
    const session = sessionFor(c, c.req.param("id"));
    const payload = parseBody(saveSchema, await readJson(c));
    const steps = payload.steps ?? session.steps;
    if (steps.length === 0) {
      throw new HTTPException(422, { message: "Record at least one step before saving" });
    }

    const blueprint = parseBody(blueprintSchema, {
      suiteId: session.suiteId,
      name: payload.name,
      description: payload.description ?? null,
      test: { type: "ui-scenario", steps },
    });
    const test = blueprintTest(blueprint);

    const created = await createScenarioSpec(
      store,
      {
        suiteId: session.suiteId,
        name: blueprint.name,
        description: blueprint.description ?? null,
        steps: test.type === "ui-scenario" ? test.steps : [],
        metadata: {
          recorder: {
            at: new Date().toISOString(),
            sessionId: session.id,
          },
        },
      },
      actor(c),
    );

    sessions.delete(session.id);
    return c.json(created, 201);
  });

  return routes;
}

const startSchema = z.object({
  suiteId: z.string().trim().min(1, "Select a suite"),
  url: z.string().trim().url("Enter a valid URL"),
  browser: z.string().trim().min(1).nullable().optional(),
});

const fileSchema = z.object({
  assetId: z.string().trim().min(1, "Choose a file"),
});

const saveSchema = z.object({
  name: z.string().trim().min(1, "A spec needs a name"),
  description: z.string().trim().nullable().optional(),
  steps: z.array(z.unknown()).min(1).optional(),
});
