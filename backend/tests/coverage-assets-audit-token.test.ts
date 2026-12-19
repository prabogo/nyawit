import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDatabase, migrate, type Database } from "../src/db/client";
import {
  assetsForSpec,
  createAsset,
  deleteAsset,
  getAsset,
  listAssets,
  readAssetFile,
  referencingSpecs,
  safeFileName,
  syncSpecAssets,
  type AssetConfig,
} from "../src/lib/asset-store";
import {
  listAuditEvents,
  recordAuditEvent,
} from "../src/lib/audit-store";
import { createApiTokenStore } from "../src/lib/api-token-store";
import { createSuiteStore } from "../src/lib/suite-store";

function resultDb(responses: unknown[]): Database {
  let index = 0;
  const db = ((first: TemplateStringsArray | string, ..._values: unknown[]) => {
    if (typeof first === "string") {
      return first;
    }
    const text = first.join("");
    if (text.trim() === "" || text.trim().startsWith("AND ")) {
      return Promise.resolve("");
    }
    const next = responses[index++];
    if (next instanceof Error) {
      return Promise.reject(next);
    }
    if (text.includes("total")) {
      return Promise.resolve([{ total: next as string }]);
    }
    return Promise.resolve(next ?? []);
  }) as unknown as Database;
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "begin") {
        return async (fn: (tx: unknown) => Promise<void>) => fn(db);
      }
      return Reflect.get(target, prop) as unknown;
    },
    apply(target, thisArg, args) {
      return Reflect.apply(target as (...a: unknown[]) => unknown, thisArg, args);
    },
  });
}

describe("asset store helpers without a database", () => {
  it("handles names with no safe characters and long names", () => {
    expect(safeFileName("///").startsWith("file-")).toBe(true);
    expect(safeFileName(`${"a".repeat(200)}.txt`)).toHaveLength(120);
  });

  it("validates file data and storage failures", async () => {
    const config: AssetConfig = {
      dir: "/tmp/nyawit-unused-assets",
      maxBytes: 1024,
      maxTotalBytes: 1024,
      allowedExtensions: [],
    };

    const invalid = await createAsset(
      resultDb(["0"]),
      config,
      { fileName: "file.bin", dataBase64: undefined as unknown as string },
      null,
    );
    expect(invalid).toEqual({
      ok: false,
      status: 422,
      message: "File data must be base64",
    });

    const empty = await createAsset(
      resultDb(["0"]),
      config,
      { fileName: "file.bin", dataBase64: "" },
      null,
    );
    expect(empty).toEqual({
      ok: false,
      status: 422,
      message: "The file is empty",
    });

    const unsupported = await createAsset(
      resultDb(["0"]),
      { ...config, allowedExtensions: ["png"] },
      { fileName: "notes", dataBase64: "YQ==" },
      null,
    );
    expect(unsupported).toEqual({
      ok: false,
      status: 415,
      message: 'Unsupported file type. Allowed: png',
    });

    const tooBig = await createAsset(
      resultDb(["0"]),
      { ...config, maxBytes: 2 },
      { fileName: "file.bin", dataBase64: "YWJj" },
      null,
    );
    expect(tooBig.ok).toBe(false);

    const full = await createAsset(
      resultDb(["100"]),
      { ...config, maxTotalBytes: 100 },
      { fileName: "file.bin", dataBase64: "YWJj" },
      null,
    );
    expect(full).toEqual({
      ok: false,
      status: 413,
      message: "The asset library is full (100 bytes)",
    });

    const invalidPath = await createAsset(
      resultDb(["0"]),
      { ...config, dir: "/" },
      { fileName: "file.bin", dataBase64: "YWJj" },
      null,
    );
    expect(invalidPath).toEqual({
      ok: false,
      status: 422,
      message: "Invalid file name",
    });

    const dir = await mkdtemp(join(tmpdir(), "nyawit-asset-file-"));
    const fileAsDir = join(dir, "not-a-directory");
    await Bun.write(fileAsDir, "x");
    try {
      const storageError = await createAsset(
        resultDb(["0"]),
        { ...config, dir: fileAsDir },
        { fileName: "file.bin", dataBase64: "YWJj" },
        null,
      );
      expect(storageError.ok).toBe(false);
      if (!storageError.ok) {
        expect(storageError.status).toBe(422);
        expect(storageError.message).toContain("Could not store the file");
      }

      const insertError = await createAsset(
        resultDb(["0", new Error("insert failed")]),
        { ...config, dir },
        { fileName: "file.bin", dataBase64: "YWJj" },
        null,
      ).catch((error: unknown) => error);
      expect(insertError).toBeInstanceOf(Error);
      expect((insertError as Error).message).toBe("insert failed");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("ignores a cleanup failure after a database insert error", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nyawit-asset-cleanup-"));
    try {
      const db = ((first: TemplateStringsArray | string, ...values: unknown[]) => {
        if (typeof first === "string") return first;
        const text = first.join("");
        if (text.includes("total")) {
          return Promise.resolve([{ total: "0" }]);
        }
        if (text.includes("INSERT")) {
          const storagePath = values.find(
            (value): value is string =>
              typeof value === "string" &&
              value.startsWith("asset_") &&
              value.includes("/"),
          );
          const target = join(dir, storagePath ?? "missing");
          rmSync(target, { recursive: true, force: true });
          mkdirSync(target, { recursive: true });
          writeFileSync(join(target, "child.txt"), "x");
          return Promise.reject(new Error("insert failed"));
        }
        return Promise.resolve([]);
      }) as unknown as Database;
      const error = await createAsset(
        db,
        {
          dir,
          maxBytes: 1024,
          maxTotalBytes: 1024,
          allowedExtensions: [],
        },
        { fileName: "file.bin", dataBase64: "YWJj" },
        null,
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe("insert failed");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("ignores failures removing an asset file", async () => {
    const root = await mkdtemp(join(tmpdir(), "nyawit-delete-asset-"));
    const assetDir = join(root, "asset_dir");
    await Bun.write(join(assetDir, "child.txt"), "x");
    try {
      const result = await deleteAsset(
        resultDb([[], [{ storage_path: "asset_dir" }]]),
        {
          dir: root,
          maxBytes: 1024,
          maxTotalBytes: 1024,
          allowedExtensions: [],
        },
        "asset_dir",
      );
      expect(result).toEqual({ ok: true });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("reads audit rows with object, string, invalid and missing details", async () => {
    const rows = [
      {
        node_id: "audit_1",
        actor_sub: "user",
        actor_name: "User",
        action: "created",
        subject_type: "run",
        subject_id: "run_1",
        detail: { ok: true },
        at: new Date("2026-01-01T00:00:00.000Z"),
      },
      {
        node_id: "audit_2",
        actor_sub: null,
        actor_name: null,
        action: "updated",
        subject_type: null,
        subject_id: null,
        detail: '{"parsed":true}',
        at: "2026-01-02T00:00:00.000Z",
      },
      {
        node_id: "audit_3",
        actor_sub: null,
        actor_name: null,
        action: "deleted",
        subject_type: null,
        subject_id: null,
        detail: "{not json",
        at: null,
      },
    ];
    const events = await listAuditEvents(resultDb([rows]), {
      subjectType: "run",
      subjectId: "run_1",
      limit: 5,
    });
    expect(events[0]?.detail).toEqual({ ok: true });
    expect(events[0]?.at).toBe("2026-01-01T00:00:00.000Z");
    expect(events[1]?.detail).toEqual({ parsed: true });
    expect(events[1]?.at).toBe("2026-01-02T00:00:00.000Z");
    expect(events[2]?.detail).toEqual({});
    expect(events[2]?.at).toBe("");

    const emptyRows = await listAuditEvents(resultDb([[]]), {
      subjectType: null,
      subjectId: null,
      limit: 0,
    });
    expect(emptyRows).toEqual([]);
  });

  it("falls back to an empty detail for null audit entries", async () => {
    const rows = [
      {
        node_id: "audit_4",
        actor_sub: null,
        actor_name: null,
        action: "x",
        subject_type: null,
        subject_id: null,
        detail: null,
        at: new Date("2026-03-01T00:00:00.000Z"),
      },
      {
        node_id: "audit_5",
        actor_sub: null,
        actor_name: null,
        action: "x",
        subject_type: null,
        subject_id: null,
        detail: undefined,
        at: null,
      },
    ];
    const events = await listAuditEvents(resultDb([rows]));
    expect(events.map((event) => event.detail)).toEqual([{}, {}]);
  });

  it("ignores a failure to update last-used timestamps", async () => {
    const row = {
      node_id: "tok_1",
      name: "agent",
      token_prefix: "nyawit_mcp_abcdefg",
      owner_subject: "user-1",
      owner_username: "alice",
      created_by: "user-1",
      created_at: new Date("2026-01-01T00:00:00.000Z"),
      last_used_at: null,
      revoked_at: null,
    };
    const fn = ((first: TemplateStringsArray | string) => {
      if (typeof first === "string") return first;
      const text = first.join("");
      if (text.includes("WHERE token_hash")) {
        return Promise.resolve([row]);
      }
      if (text.includes("UPDATE")) {
        return Promise.reject(new Error("write failed"));
      }
      return Promise.resolve([]);
    }) as unknown as Database;
    const db = fn;
    const store = createApiTokenStore(db);
    const verified = await store.verifyToken("nyawit_mcp_secret");
    expect(verified?.id).toBe("tok_1");
  });

  it("covers token display helpers through a fake store database", async () => {
    const rows = [
      {
        node_id: "tok_2",
        name: "agent",
        token_prefix: "nyawit_mcp_abcdefg",
        owner_subject: "user-1",
        owner_username: null,
        created_by: null,
        created_at: "2026-01-01T00:00:00.000Z",
        last_used_at: null,
        revoked_at: null,
      },
    ];
    const db = resultDb([rows]);
    const store = createApiTokenStore(db);
    const listed = await store.listTokens();
    expect(listed[0]?.createdAt).toBe("2026-01-01T00:00:00.000Z");
  });
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DATABASE_URL)("asset, audit and token stores", () => {
  let db: Database;
  let dir = "";
  const config = (): AssetConfig => ({
    dir,
    maxBytes: 16 * 1024,
    maxTotalBytes: 64 * 1024,
    allowedExtensions: ["png", "txt", "bin"],
  });

  beforeAll(async () => {
    db = createDatabase({
      url: TEST_DATABASE_URL!,
      maxConnections: 4,
      connectionTimeoutSeconds: 10,
    });
    await migrate(db);
    dir = await mkdtemp(join(tmpdir(), "nyawit-assets-"));
  });

  afterAll(async () => {
    await db.close({ timeout: 5 });
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("creates, searches, reads and deletes assets", async () => {
    const created = await createAsset(
      db,
      config(),
      {
        fileName: "photo.PNG",
        dataBase64: Buffer.from("image-bytes").toString("base64"),
        contentType: "image/png",
      },
      "user-1",
    );
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("asset not created");

    const customType = await createAsset(
      db,
      { ...config(), allowedExtensions: [] },
      {
        name: "Custom name",
        fileName: "data.unknownext",
        dataBase64: Buffer.from("abc").toString("base64"),
        contentType: "text/custom",
      },
      null,
    );
    expect(customType.ok).toBe(true);
    if (!customType.ok) throw new Error("custom asset not created");
    expect(customType.value.contentType).toBe("text/custom");
    expect(customType.value.name).toBe("Custom name");

    const fallbackType = await createAsset(
      db,
      { ...config(), allowedExtensions: [] },
      {
        fileName: "data.unknownext",
        dataBase64: Buffer.from("abc").toString("base64"),
        contentType: "not a mime",
      },
      null,
    );
    expect(fallbackType.ok).toBe(true);
    if (!fallbackType.ok) throw new Error("fallback asset not created");
    expect(fallbackType.value.contentType).toBe("application/octet-stream");

    expect((await listAssets(db, "photo")).some((a) => a.id === created.value.id)).toBe(true);
    expect((await listAssets(db)).some((a) => a.id === created.value.id)).toBe(true);
    expect((await getAsset(db, created.value.id))?.fileName).toBe("photo.PNG");

    const file = await readAssetFile(db, config(), created.value.id);
    expect(file?.data.toString()).toBe("image-bytes");
    expect(await readAssetFile(db, config(), "asset_missing")).toBeNull();

    await rm(join(dir, created.value.id, "photo.PNG"), { force: true });
    expect(await readAssetFile(db, config(), created.value.id)).toBeNull();

    const missingDelete = await deleteAsset(db, config(), "asset_missing");
    expect(missingDelete).toEqual({
      ok: false,
      status: 409,
      message: "Asset does not exist",
      references: [],
    });

    const deleted = await deleteAsset(db, config(), customType.value.id);
    expect(deleted).toEqual({ ok: true });
  });

  it("blocks deleting referenced assets and syncs spec assets", async () => {
    const suiteStore = createSuiteStore(db);
    const suffix = crypto.randomUUID().slice(0, 8);
    const suite = await suiteStore.createSuite(
      {
        key: `asset-${suffix}`,
        name: "Asset suite",
        baseUrl: "https://example.test",
        env: {},
        browser: null,
        specPattern: "e2e/**/*.spec.ts",
        description: null,
        metadata: {},
      },
      null,
    );
    const specA = await suiteStore.createSpec(
      {
        suiteId: suite.id,
        path: `e2e/asset-a-${suffix}.spec.ts`,
        name: "Asset A",
        description: null,
        content: "test()",
        env: {},
        metadata: {},
      },
      null,
    );
    const specB = await suiteStore.createSpec(
      {
        suiteId: suite.id,
        path: `e2e/asset-b-${suffix}.spec.ts`,
        name: "Asset B",
        description: null,
        content: "test()",
        env: {},
        metadata: {},
      },
      null,
    );
    const asset = await createAsset(
      db,
      config(),
      {
        fileName: "shared.txt",
        dataBase64: Buffer.from("shared").toString("base64"),
      },
      "user-1",
    );
    expect(asset.ok).toBe(true);
    if (!asset.ok) throw new Error("asset not created");

    await syncSpecAssets(db, specA.id, [asset.value.id, asset.value.id, " "]);
    await syncSpecAssets(db, specB.id, [asset.value.id]);
    const refs = await referencingSpecs(db, asset.value.id);
    expect(refs.length).toBe(2);
    expect(refs.map((ref) => ref.suiteKey)).toEqual([suite.key, suite.key]);

    const blocked = await deleteAsset(db, config(), asset.value.id);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.message).toBe("Asset is used by 2 specs");
      expect(blocked.references).toHaveLength(2);
    }

    expect((await assetsForSpec(db, specA.id)).map((a) => a.id)).toEqual([asset.value.id]);
    await syncSpecAssets(db, specA.id, []);
    await syncSpecAssets(db, specB.id, []);
    expect(await assetsForSpec(db, specA.id)).toEqual([]);
    expect(await deleteAsset(db, config(), asset.value.id)).toEqual({ ok: true });

    await suiteStore.deleteSuite(suite.id);
  });

  it("records and lists audit events with filters", async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const first = await recordAuditEvent(db, {
      actorSub: "user-1",
      actorName: "Alice",
      action: "created",
      subjectType: `type-${suffix}`,
      subjectId: `subject-${suffix}`,
    });
    expect(first.detail).toEqual({});

    const second = await recordAuditEvent(db, {
      actorSub: null,
      actorName: null,
      action: "updated",
      subjectType: `type-${suffix}`,
      subjectId: `subject-${suffix}`,
      detail: { field: "name" },
    });
    expect(second.detail).toEqual({ field: "name" });

    const filtered = await listAuditEvents(db, {
      subjectType: `type-${suffix}`,
      subjectId: `subject-${suffix}`,
      limit: 1,
    });
    expect(filtered).toHaveLength(1);

    const all = await listAuditEvents(db, { subjectType: "  ", subjectId: " ", limit: 0 });
    expect(all.some((event) => event.id === first.id)).toBe(true);
  });
});
