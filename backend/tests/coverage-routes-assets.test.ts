import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDatabase, migrate, type Database } from "../src/db/client";
import { assetRoutes } from "../src/routes/assets";
import {
  authHeaders,
  coverageUser,
  jsonHeaders,
  mountRoutes,
  tokenFor,
} from "./coverage-route-helpers";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DATABASE_URL)("asset route coverage", () => {
  let db: Database;
  let dir: string;
  const assetIds: string[] = [];
  const suiteIds: string[] = [];

  const baseConfig = {
    dir: "",
    maxBytes: 1024 * 1024,
    maxTotalBytes: 100 * 1024 * 1024,
    allowedExtensions: [] as string[],
  };

  beforeAll(async () => {
    db = createDatabase({
      url: TEST_DATABASE_URL!,
      maxConnections: 4,
      connectionTimeoutSeconds: 10,
    });
    await migrate(db);
    dir = await mkdtemp(join(tmpdir(), "nyawit-asset-routes-"));
    baseConfig.dir = dir;
  });

  afterAll(async () => {
    for (const suiteId of suiteIds) {
      await db`DELETE FROM suites WHERE node_id = ${suiteId}`.catch(() => undefined);
    }
    for (const assetId of assetIds) {
      await db`DELETE FROM assets WHERE node_id = ${assetId}`.catch(() => undefined);
    }
    await db.close({ timeout: 5 }).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  });

  function makeApp(
    config: Partial<typeof baseConfig> = {},
    user = coverageUser,
  ) {
    return mountRoutes(
      assetRoutes(
        tokenFor(user),
        db,
        { ...baseConfig, ...config },
        ["admins"],
      ),
    );
  }

  async function upload(
    app: ReturnType<typeof makeApp>,
    body: Record<string, unknown> = {},
  ) {
    const response = await app.request("/assets", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        fileName: "receipt.pdf",
        contentType: "application/pdf",
        dataBase64: Buffer.from("hello asset").toString("base64"),
        ...body,
      }),
    });
    if (response.status === 201) {
      const payload = (await response.clone().json()) as { id: string };
      assetIds.push(payload.id);
    }
    return response;
  }

  it("uploads, lists, reads and serves asset content", async () => {
    const app = makeApp();
    const created = await upload(app, {
      name: "Receipt Upload",
      fileName: "receipt.pdf",
    });
    expect(created.status).toBe(201);
    const asset = (await created.json()) as {
      id: string;
      name: string;
      fileName: string;
      contentType: string;
      byteSize: number;
      createdBy: string;
    };
    expect(asset).toMatchObject({
      name: "Receipt Upload",
      fileName: "receipt.pdf",
      contentType: "application/pdf",
      byteSize: Buffer.byteLength("hello asset"),
      createdBy: "user-1",
    });

    const listed = await app.request("/assets?search=receipt", {
      headers: authHeaders,
    });
    expect(listed.status).toBe(200);
    const listBody = (await listed.json()) as { assets: { id: string }[] };
    expect(listBody.assets.map((entry) => entry.id)).toContain(asset.id);

    const all = await app.request("/assets", { headers: authHeaders });
    expect(all.status).toBe(200);
    expect(((await all.json()) as { assets: unknown[] }).assets.length).toBeGreaterThan(0);

    const found = await app.request(`/assets/${asset.id}`, {
      headers: authHeaders,
    });
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({ id: asset.id, name: "Receipt Upload" });

    const content = await app.request(`/assets/${asset.id}/content`, {
      headers: authHeaders,
    });
    expect(content.status).toBe(200);
    expect(content.headers.get("content-type")).toBe("application/pdf");
    expect(content.headers.get("content-length")).toBe(
      String(Buffer.byteLength("hello asset")),
    );
    expect(content.headers.get("content-disposition")).toBe(
      'attachment; filename="receipt.pdf"',
    );
    expect(content.headers.get("content-security-policy")).toBe(
      "sandbox; default-src 'none'",
    );
    expect(content.headers.get("x-content-type-options")).toBe("nosniff");
    expect(content.headers.get("cache-control")).toBe("private, max-age=300");
    expect(await content.text()).toBe("hello asset");
  });

  it("sanitises quoted file names when serving content", async () => {
    const app = makeApp();
    const created = await upload(app, { fileName: "plain.txt" });
    const asset = (await created.json()) as { id: string };
    const fileName = 'quote"name.txt';
    await db`
      UPDATE ${db("assets")} SET file_name = ${fileName}
      WHERE node_id = ${asset.id}
    `;

    const content = await app.request(`/assets/${asset.id}/content`, {
      headers: authHeaders,
    });
    expect(content.status).toBe(200);
    expect(content.headers.get("content-disposition")).toBe(
      'attachment; filename="quotename.txt"',
    );
  });

  it("validates upload input and maps storage failures", async () => {
    const app = makeApp();
    const invalid = await upload(app, { fileName: "" });
    expect(invalid.status).toBe(422);

    const badJson = await app.request("/assets", {
      method: "POST",
      headers: jsonHeaders(),
      body: "{not-json",
    });
    expect(badJson.status).toBe(400);

    const disallowedApp = makeApp({ allowedExtensions: ["png"] });
    const unsupported = await upload(disallowedApp, {
      fileName: "show.exe",
      dataBase64: Buffer.from("x").toString("base64"),
    });
    expect(unsupported.status).toBe(415);
    const unsupportedBody = (await unsupported.json()) as { message: string };
    expect(unsupportedBody.message).toContain("Unsupported file type");

    const smallApp = makeApp({ maxBytes: 2 });
    const tooLarge = await upload(smallApp, {
      fileName: "large.txt",
      dataBase64: Buffer.from("too large indeed").toString("base64"),
    });
    expect(tooLarge.status).toBe(413);

    const empty = await upload(app, {
      fileName: "empty.txt",
      dataBase64: Buffer.from(" ").toString("base64"),
    });
    expect(empty.status).toBe(201);

    const emptyArray = await upload(app, {
      fileName: "empty-array.txt",
      dataBase64: "",
    });
    expect(emptyArray.status).toBe(422);
  });

  it("404s missing assets, missing files and missing content", async () => {
    const app = makeApp();

    const missingAsset = await app.request("/assets/missing", {
      headers: authHeaders,
    });
    expect(missingAsset.status).toBe(404);

    const missingContent = await app.request("/assets/missing/content", {
      headers: authHeaders,
    });
    expect(missingContent.status).toBe(404);

    const created = await upload(app, { fileName: "vanish.txt" });
    const asset = (await created.json()) as { id: string; fileName: string };
    await unlink(join(dir, asset.id, asset.fileName));
    const missingFile = await app.request(`/assets/${asset.id}/content`, {
      headers: authHeaders,
    });
    expect(missingFile.status).toBe(404);
    expect(await missingFile.json()).toMatchObject({
      message: "Asset file is missing",
    });
  });

  it("deletes unreferenced assets and blocks referenced assets", async () => {
    const app = makeApp();

    const missing = await app.request("/assets/missing", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(missing.status).toBe(404);

    const created = await upload(app, { fileName: "delete-me.txt" });
    const asset = (await created.json()) as { id: string };
    const deleted = await app.request(`/assets/${asset.id}`, {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleted.status).toBe(204);
    const afterDelete = await app.request(`/assets/${asset.id}`, {
      headers: authHeaders,
    });
    expect(afterDelete.status).toBe(404);

    const referenced = await upload(app, { fileName: "referenced.txt" });
    const referencedAsset = (await referenced.json()) as { id: string };
    const suffix = crypto.randomUUID().slice(0, 8);
    const suiteId = `suite_cov_${suffix}`;
    const specId = `spec_cov_${suffix}`;
    suiteIds.push(suiteId);
    const suiteKey = `cov-${suffix}`;
    await db`
      INSERT INTO ${db("suites")} (node_id, key, name, spec_pattern)
      VALUES (${suiteId}, ${suiteKey}, 'Coverage Suite', 'e2e/**/*.spec.ts')
    `;
    await db`
      INSERT INTO ${db("specs")} (
        node_id, suite_id, path, name, content, checksum, size_bytes
      )
      VALUES (
        ${specId}, ${suiteId}, 'e2e/coverage.spec.ts', 'Coverage', '// coverage',
        'checksum', 11
      )
    `;
    await db`
      INSERT INTO ${db("spec_assets")} (spec_id, asset_id)
      VALUES (${specId}, ${referencedAsset.id})
    `;

    const conflict = await app.request(`/assets/${referencedAsset.id}`, {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(conflict.status).toBe(409);
    const conflictBody = (await conflict.json()) as { message: string };
    expect(conflictBody.message).toContain(`${suiteKey}/e2e/coverage.spec.ts`);
  });
});
