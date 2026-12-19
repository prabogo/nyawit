import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

export type ObjectStoreConfig = {
  dir: string;
};

export type StoredObject = {
  sha256: string;
  storagePath: string;
  byteSize: number;
  created: boolean;
};

export function sha256Of(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function objectPath(sha256: string): string {
  return `${sha256.slice(0, 2)}/${sha256}`;
}

function targetFor(config: ObjectStoreConfig, storagePath: string): string | null {
  if (storagePath === "" || storagePath.includes("\0")) {
    return null;
  }
  const root = resolve(config.dir);
  const target = resolve(root, storagePath);
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    return null;
  }
  return target;
}

export async function putObject(
  config: ObjectStoreConfig,
  data: Uint8Array,
): Promise<StoredObject> {
  const sha256 = sha256Of(data);
  const storagePath = objectPath(sha256);
  const target = targetFor(config, storagePath);
  if (!target) {
    throw new Error("Invalid object storage path");
  }

  try {
    await access(target);
    return { sha256, storagePath, byteSize: data.byteLength, created: false };
  } catch {
  }

  await mkdir(dirname(target), { recursive: true });
  const temp = `${target}.tmp-${randomUUID()}`;
  try {
    await writeFile(temp, data);
    await rename(temp, target);
  } catch (error) {
    try {
      await rm(temp, { force: true });
    } catch {
    }
    try {
      await access(target);
      return { sha256, storagePath, byteSize: data.byteLength, created: false };
    } catch {
      throw error;
    }
  }

  return { sha256, storagePath, byteSize: data.byteLength, created: true };
}

export async function readObject(
  config: ObjectStoreConfig,
  storagePath: string | null | undefined,
): Promise<Buffer | null> {
  if (!storagePath) {
    return null;
  }
  const target = targetFor(config, storagePath);
  if (!target) {
    return null;
  }
  try {
    return await readFile(target);
  } catch {
    return null;
  }
}

export async function removeObject(
  config: ObjectStoreConfig,
  storagePath: string | null | undefined,
): Promise<void> {
  if (!storagePath) {
    return;
  }
  const target = targetFor(config, storagePath);
  if (!target) {
    return;
  }
  try {
    await rm(target, { force: true });
  } catch {
  }
}

export function defaultObjectStoreConfig(): ObjectStoreConfig {
  return {
    dir: process.env.SCREENSHOTS_DIR || join(tmpdir(), "nyawit-screenshots"),
  };
}
