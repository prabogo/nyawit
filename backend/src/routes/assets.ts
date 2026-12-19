import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { requireAuth } from "../middleware/auth";
import { actor, parseBody, readJson } from "../lib/route-helpers";
import {
  createAsset,
  deleteAsset,
  getAsset,
  listAssets,
  readAssetFile,
  type AssetConfig,
} from "../lib/asset-store";
import type { Database } from "../db/client";
import type { AppBindings, VerifyToken } from "../types";

export function assetRoutes(
  verifyToken: VerifyToken,
  db: Database,
  config: AssetConfig,
  portalGroups: readonly string[],
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  const guard = requireAuth(verifyToken, portalGroups);

  routes.get("/assets", guard, async (c) => {
    const assets = await listAssets(db, c.req.query("search") ?? null);
    return c.json({ assets });
  });

  routes.post("/assets", guard, async (c) => {
    const payload = parseBody(uploadSchema, await readJson(c));
    const result = await createAsset(
      db,
      config,
      {
        name: payload.name,
        fileName: payload.fileName,
        contentType: payload.contentType,
        dataBase64: payload.dataBase64,
      },
      actor(c),
    );

    if (!result.ok) {
      throw new HTTPException(result.status, { message: result.message });
    }
    return c.json(result.value, 201);
  });

  routes.get("/assets/:assetId", guard, async (c) => {
    const asset = await getAsset(db, c.req.param("assetId"));
    if (!asset) {
      throw new HTTPException(404, { message: "Asset does not exist" });
    }
    return c.json(asset);
  });

  routes.get("/assets/:assetId/content", guard, async (c) => {
    const file = await readAssetFile(db, config, c.req.param("assetId"));
    if (!file) {
      throw new HTTPException(404, { message: "Asset file is missing" });
    }

    const headers = new Headers();
    headers.set("content-type", file.asset.contentType);
    headers.set("content-length", String(file.data.byteLength));
    headers.set(
      "content-disposition",
      `attachment; filename="${file.asset.fileName.replace(/"/g, "")}"`,
    );
    headers.set("content-security-policy", "sandbox; default-src 'none'");
    headers.set("x-content-type-options", "nosniff");
    headers.set("cache-control", "private, max-age=300");
    return new Response(new Uint8Array(file.data), { status: 200, headers });
  });

  routes.delete("/assets/:assetId", guard, async (c) => {
    const asset = await getAsset(db, c.req.param("assetId"));
    if (!asset) {
      throw new HTTPException(404, { message: "Asset does not exist" });
    }

    const result = await deleteAsset(db, config, asset.id);
    if (!result.ok) {
      throw new HTTPException(result.status, {
        message:
          result.references.length > 0
            ? `${result.message}: ${result.references
                .map((ref) => `${ref.suiteKey}/${ref.path}`)
                .join(", ")}`
            : result.message,
      });
    }
    return c.body(null, 204);
  });

  return routes;
}

const uploadSchema = z.object({
  name: z.string().trim().max(160).optional(),
  fileName: z.string().trim().min(1).max(200),
  contentType: z.string().trim().max(120).optional(),
  dataBase64: z.string().min(1),
});
