import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { requireAuth } from "../middleware/auth";
import {
  buildBundleFiles,
  buildEvidenceManifest,
  evidenceDigest,
  zipStore,
  type EvidenceManifest,
  type EvidenceService,
} from "../lib/evidence";
import { parseBody, readJson } from "../lib/route-helpers";
import type { SuiteStoreApi } from "../lib/suite-store";
import type { AppBindings, VerifyToken } from "../types";

export function evidenceRoutes(
  verifyToken: VerifyToken,
  store: SuiteStoreApi,
  evidence: EvidenceService,
  portalGroups: readonly string[],
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  const guard = requireAuth(verifyToken, portalGroups);

  routes.get("/evidence/public-key", guard, (c) => {
    const pem = evidence.publicKeyPem();
    return c.json({
      enabled: evidence.enabled,
      algorithm: evidence.algorithm,
      keys: pem
        ? [
            {
              keyId: evidence.keyId,
              algorithm: evidence.algorithm,
              publicKey: pem,
            },
          ]
        : [],
    });
  });

  routes.post("/evidence/verify", guard, async (c) => {
    const payload = parseBody(verifySchema, await readJson(c));

    const digest =
      payload.digest ??
      (payload.manifest
        ? evidenceDigest(payload.manifest as EvidenceManifest)
        : null);

    if (!digest) {
      throw new HTTPException(422, {
        message: "Provide a digest or a manifest to verify",
      });
    }

    const valid = evidence.verifyDigest(digest, payload.signature, payload.keyId ?? null);
    return c.json({ valid, digest });
  });

  routes.get("/runs/:runId/evidence", guard, async (c) => {
    const run = await store.getRun(c.req.param("runId"));
    if (!run) {
      throw new HTTPException(404, { message: "Run does not exist" });
    }

    const manifest = buildEvidenceManifest(run);
    const digest = run.evidenceDigest ?? evidenceDigest(manifest);
    const verified = Boolean(
      run.evidenceSignature &&
        evidence.verifyDigest(digest, run.evidenceSignature, run.evidenceKeyId ?? null),
    );

    return c.json({
      runId: run.id,
      digest,
      evidenceDigest: run.evidenceDigest,
      signed: Boolean(run.evidenceSignature),
      verified,
      keyId: run.evidenceKeyId,
      algorithm: evidence.algorithm,
      frozenAt: run.evidenceFrozenAt ?? null,
      redacted: true,
      manifest,
    });
  });

  routes.get("/runs/:runId/evidence/bundle", guard, async (c) => {
    const run = await store.getRun(c.req.param("runId"));
    if (!run) {
      throw new HTTPException(404, { message: "Run does not exist" });
    }

    const manifest = buildEvidenceManifest(run);
    const screenshots = await store.getRunScreenshotsData(run.id);
    const traces = await store.getRunTracesData(run.id);
    const files = buildBundleFiles(
      run,
      manifest,
      screenshots.map((shot) => ({
        id: shot.id,
        contentType: shot.contentType,
        data: Buffer.from(shot.dataBase64, "base64"),
      })),
      traces.map((trace) => ({
        id: trace.id,
        fileName: trace.fileName,
        contentType: trace.contentType,
        data: Buffer.from(trace.dataBase64, "base64"),
      })),
    );

    const bytes = zipStore(files);
    const digest = run.evidenceDigest ?? evidenceDigest(manifest);

    const headers = new Headers();
    headers.set("content-type", "application/zip");
    headers.set("content-length", String(bytes.byteLength));
    headers.set("content-disposition", `attachment; filename="nyawit-${run.id}.zip"`);
    headers.set("x-evidence-digest", digest);
    headers.set("cache-control", "private, max-age=300");
    return new Response(new Uint8Array(bytes), { status: 200, headers });
  });

  return routes;
}

const verifySchema = z.object({
  digest: z.string().trim().min(1).optional(),
  signature: z.string().min(1),
  keyId: z.string().trim().min(1).optional(),
  manifest: z.unknown().optional(),
});
