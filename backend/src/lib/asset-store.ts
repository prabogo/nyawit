import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";

import type { Database } from "../db/client";


export type Asset = {
  id: string;
  name: string;
  fileName: string;
  contentType: string;
  byteSize: number;
  sha256: string;
  createdBy: string | null;
  createdAt: string | null;
};

export type AssetInput = {
  name?: string;
  fileName: string;
  contentType?: string;
  dataBase64: string;
};

export type AssetConfig = {
  dir: string;
  maxBytes: number;
  maxTotalBytes: number;
  allowedExtensions: string[];
};

export type AssetError = {
  ok: false;
  status: 413 | 415 | 422;
  message: string;
};

export type AssetResult<T> = { ok: true; value: T } | AssetError;

type AssetRow = {
  node_id: string;
  name: string;
  file_name: string;
  content_type: string;
  byte_size: number;
  sha256: string;
  storage_path: string;
  created_by: string | null;
  created_at: Date | string | null;
};

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  xml: "application/xml",
  zip: "application/zip",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toAsset(row: AssetRow): Asset {
  return {
    id: row.node_id,
    name: row.name,
    fileName: row.file_name,
    contentType: row.content_type,
    byteSize: Number(row.byte_size) || 0,
    sha256: row.sha256,
    createdBy: row.created_by,
    createdAt: iso(row.created_at),
  };
}

export function safeFileName(value: string): string {
  const base = basename(value).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+/, "");
  const trimmed = base.length > 0 ? base : `file-${randomUUID()}`;
  return trimmed.slice(-120);
}

export function extensionOf(fileName: string): string {
  return extname(fileName).replace(/^\./, "").toLowerCase();
}

function contentTypeFor(fileName: string, fallback?: string): string {
  const byExtension = MIME_BY_EXTENSION[extensionOf(fileName)];
  if (byExtension) return byExtension;
  if (fallback && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(fallback)) return fallback;
  return "application/octet-stream";
}

async function totalUsage(db: Database): Promise<number> {
  const rows = await db<{ total: string | null }[]>`
    SELECT COALESCE(sum(byte_size), 0)::text AS total FROM ${db("assets")}
  `;
  return Number(rows[0]?.total ?? 0) || 0;
}

export async function listAssets(
  db: Database,
  search: string | null = null,
): Promise<Asset[]> {
  const term = search?.trim().toLowerCase() ?? "";
  const rows = term
    ? await db<AssetRow[]>`
        SELECT node_id, name, file_name, content_type, byte_size, sha256,
               storage_path, created_by, created_at
        FROM ${db("assets")}
        WHERE lower(name) LIKE ${`%${term}%`} OR lower(file_name) LIKE ${`%${term}%`}
        ORDER BY created_at DESC
      `
    : await db<AssetRow[]>`
        SELECT node_id, name, file_name, content_type, byte_size, sha256,
               storage_path, created_by, created_at
        FROM ${db("assets")}
        ORDER BY created_at DESC
      `;
  return rows.map(toAsset);
}

export async function getAsset(db: Database, assetId: string): Promise<Asset | null> {
  const rows = await db<AssetRow[]>`
    SELECT node_id, name, file_name, content_type, byte_size, sha256,
           storage_path, created_by, created_at
    FROM ${db("assets")}
    WHERE node_id = ${assetId}
  `;
  return rows[0] ? toAsset(rows[0]) : null;
}

export type AssetFile = {
  asset: Asset;
  data: Buffer;
};

export async function readAssetFile(
  db: Database,
  config: AssetConfig,
  assetId: string,
): Promise<AssetFile | null> {
  const rows = await db<AssetRow[]>`
    SELECT node_id, name, file_name, content_type, byte_size, sha256,
           storage_path, created_by, created_at
    FROM ${db("assets")}
    WHERE node_id = ${assetId}
  `;
  const row = rows[0];
  if (!row) return null;

  try {
    const data = await readFile(resolve(config.dir, row.storage_path));
    return { asset: toAsset(row), data };
  } catch {
    return null;
  }
}

export async function createAsset(
  db: Database,
  config: AssetConfig,
  input: AssetInput,
  actor: string | null,
): Promise<AssetResult<Asset>> {
  const fileName = safeFileName(input.fileName);
  const extension = extensionOf(fileName);
  if (config.allowedExtensions.length > 0 && !config.allowedExtensions.includes(extension)) {
    return {
      ok: false,
      status: 415,
      message: `Unsupported file type${extension ? ` ".${extension}"` : ""}. Allowed: ${config.allowedExtensions.join(", ")}`,
    };
  }

  let data: Buffer;
  try {
    data = Buffer.from(input.dataBase64, "base64");
  } catch {
    return { ok: false, status: 422, message: "File data must be base64" };
  }
  if (data.byteLength === 0) {
    return { ok: false, status: 422, message: "The file is empty" };
  }
  if (data.byteLength > config.maxBytes) {
    return {
      ok: false,
      status: 413,
      message: `File is ${data.byteLength} bytes; the limit is ${config.maxBytes}`,
    };
  }
  const used = await totalUsage(db);
  if (used + data.byteLength > config.maxTotalBytes) {
    return {
      ok: false,
      status: 413,
      message: `The asset library is full (${config.maxTotalBytes} bytes)`,
    };
  }

  const id = `asset_${randomUUID()}`;
  const storagePath = join(id, fileName);
  const target = resolve(config.dir, storagePath);
  const root = resolve(config.dir);
  if (!target.startsWith(`${root}/`)) {
    return { ok: false, status: 422, message: "Invalid file name" };
  }

  const sha256 = createHash("sha256").update(data).digest("hex");
  const contentType = contentTypeFor(fileName, input.contentType);

  try {
    await mkdir(resolve(config.dir, id), { recursive: true });
    const temp = `${target}.tmp-${randomUUID()}`;
    await writeFile(temp, data);
    await rename(temp, target);
  } catch (error) {
    return {
      ok: false,
      status: 422,
      message: `Could not store the file: ${error instanceof Error ? error.message : "unknown error"}`,
    };
  }

  try {
    await db`
      INSERT INTO ${db("assets")} (
        node_id, name, file_name, content_type, byte_size, sha256,
        storage_path, created_by
      )
      VALUES (
        ${id},
        ${input.name?.trim() || fileName},
        ${fileName},
        ${contentType},
        ${data.byteLength},
        ${sha256},
        ${storagePath},
        ${actor}
      )
    `;
  } catch (error) {
    await rm(target, { force: true }).catch(() => undefined);
    throw error;
  }

  return { ok: true, value: (await getAsset(db, id))! };
}

export type AssetReference = {
  id: string;
  name: string;
  path: string;
  suiteKey: string;
};

export async function referencingSpecs(
  db: Database,
  assetId: string,
): Promise<AssetReference[]> {
  const rows = await db<
    { node_id: string; name: string; path: string; suite_key: string }[]
  >`
    SELECT spec.node_id, spec.name, spec.path, suite.key AS suite_key
    FROM ${db("spec_assets")} AS link
    JOIN ${db("specs")} AS spec ON spec.node_id = link.spec_id
    JOIN ${db("suites")} AS suite ON suite.node_id = spec.suite_id
    WHERE link.asset_id = ${assetId}
    ORDER BY suite.key, spec.path
  `;
  return rows.map((row) => ({
    id: row.node_id,
    name: row.name,
    path: row.path,
    suiteKey: row.suite_key,
  }));
}

export type DeleteAssetResult =
  | { ok: true }
  | { ok: false; status: 409; message: string; references: AssetReference[] };

export async function deleteAsset(
  db: Database,
  config: AssetConfig,
  assetId: string,
): Promise<DeleteAssetResult> {
  const references = await referencingSpecs(db, assetId);
  if (references.length > 0) {
    return {
      ok: false,
      status: 409,
      message: `Asset is used by ${references.length} spec${references.length === 1 ? "" : "s"}`,
      references,
    };
  }

  const rows = await db<{ storage_path: string }[]>`
    DELETE FROM ${db("assets")} WHERE node_id = ${assetId}
    RETURNING storage_path
  `;
  if (rows.length === 0) {
    return { ok: false, status: 409, message: "Asset does not exist", references: [] };
  }

  await rm(resolve(config.dir, rows[0]!.storage_path), { force: true }).catch(
    () => undefined,
  );
  return { ok: true };
}

export async function syncSpecAssets(
  db: Database,
  specId: string,
  assetIds: readonly string[],
): Promise<void> {
  const unique = [...new Set(assetIds.filter((id) => id.trim() !== ""))];
  await db.begin(async (tx) => {
    await tx`DELETE FROM ${tx("spec_assets")} WHERE spec_id = ${specId}`;
    for (const assetId of unique) {
      await tx`
        INSERT INTO ${tx("spec_assets")} (spec_id, asset_id)
        SELECT ${specId}, ${assetId}
        WHERE EXISTS (SELECT 1 FROM ${tx("assets")} WHERE node_id = ${assetId})
        ON CONFLICT DO NOTHING
      `;
    }
  });
}

export async function assetsForSpec(db: Database, specId: string): Promise<Asset[]> {
  const rows = await db<AssetRow[]>`
    SELECT asset.node_id, asset.name, asset.file_name, asset.content_type,
           asset.byte_size, asset.sha256, asset.storage_path,
           asset.created_by, asset.created_at
    FROM ${db("spec_assets")} AS link
    JOIN ${db("assets")} AS asset ON asset.node_id = link.asset_id
    WHERE link.spec_id = ${specId}
    ORDER BY asset.file_name
  `;
  return rows.map(toAsset);
}
