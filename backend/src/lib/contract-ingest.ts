import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";

import { sha256Of } from "./object-store";

export const MOCKUP_EXTENSIONS = [
  ".html",
  ".css",
  ".js",
  ".mjs",
  ".json",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".woff2",
] as const;

export const MOCKUP_MAX_FILES = 1000;
export const MOCKUP_MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;

export type MockupEntry = {
  path: string;
  data: Uint8Array;
};

export type IngestedMockup = {
  digest: string;
  artifactRef: string;
  directory: string;
  entries: MockupEntry[];
  manifestRaw: unknown;
  warnings: string[];
};

export class ContractIngestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ContractIngestError";
  }
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

function u16(data: Uint8Array, offset: number): number {
  return data[offset]! | (data[offset + 1]! << 8);
}

function u32(data: Uint8Array, offset: number): number {
  return (
    (data[offset]! |
      (data[offset + 1]! << 8) |
      (data[offset + 2]! << 16) |
      (data[offset + 3]! << 24)) >>>
    0
  );
}

function findEndOfCentralDirectory(data: Uint8Array): number {
  const minimum = Math.max(0, data.byteLength - 65_557);
  for (let offset = data.byteLength - 22; offset >= minimum; offset -= 1) {
    if (u32(data, offset) === EOCD_SIGNATURE) {
      return offset;
    }
  }
  throw new ContractIngestError(422, "Uploaded file is not a valid zip archive");
}

function validEntryPath(raw: string): string | null {
  if (raw === "" || raw.includes("\0") || raw.includes("\\")) {
    return null;
  }
  if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) {
    return null;
  }
  const parts = raw.split("/");
  if (parts.some((part) => part === ".." || part === "." || part === "")) {
    return null;
  }
  if (raw.length > 400) {
    return null;
  }
  return raw;
}

function hasAllowedExtension(path: string): boolean {
  const lower = path.toLowerCase();
  return MOCKUP_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

export function readZipEntries(
  data: Uint8Array,
  maxUncompressedBytes = MOCKUP_MAX_UNCOMPRESSED_BYTES,
): MockupEntry[] {
  if (data.byteLength === 0) {
    throw new ContractIngestError(422, "The mockup archive is empty");
  }
  const eocd = findEndOfCentralDirectory(data);
  const entryCount = u16(data, eocd + 10);
  const centralOffset = u32(data, eocd + 16);
  if (entryCount > MOCKUP_MAX_FILES) {
    throw new ContractIngestError(413, `The archive has more than ${MOCKUP_MAX_FILES} files`);
  }
  if (entryCount === 0) {
    throw new ContractIngestError(422, "The mockup archive has no files");
  }

  const entries: MockupEntry[] = [];
  const seen = new Set<string>();
  let totalUncompressed = 0;
  let cursor = centralOffset;

  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > data.byteLength || u32(data, cursor) !== CENTRAL_SIGNATURE) {
      throw new ContractIngestError(422, "The zip central directory is corrupt");
    }
    const flags = u16(data, cursor + 8);
    const method = u16(data, cursor + 10);
    const compressedSize = u32(data, cursor + 20);
    const uncompressedSize = u32(data, cursor + 24);
    const nameLength = u16(data, cursor + 28);
    const extraLength = u16(data, cursor + 30);
    const commentLength = u16(data, cursor + 32);
    const externalAttributes = u32(data, cursor + 38);
    const localOffset = u32(data, cursor + 42);
    const nameBytes = data.slice(cursor + 46, cursor + 46 + nameLength);
    const rawName = new TextDecoder().decode(nameBytes);

    if ((flags & 0x1) !== 0) {
      throw new ContractIngestError(422, "Encrypted zip entries are not allowed");
    }

    const unixMode = (externalAttributes >>> 16) & 0xffff;
    if ((unixMode & 0o170000) === 0o120000) {
      throw new ContractIngestError(422, `Symlinks are not allowed: ${rawName}`);
    }

    const isDirectory = rawName.endsWith("/");
    const entryPath = isDirectory ? null : validEntryPath(rawName);
    if (!isDirectory && entryPath === null) {
      throw new ContractIngestError(422, `Unsafe archive path: ${rawName}`);
    }

    if (entryPath !== null) {
      if (seen.has(entryPath)) {
        throw new ContractIngestError(422, `Duplicate archive entry: ${entryPath}`);
      }
      seen.add(entryPath);
      if (!hasAllowedExtension(entryPath)) {
        throw new ContractIngestError(422, `File type is not allowed: ${entryPath}`);
      }
    }

    if (uncompressedSize > maxUncompressedBytes) {
      throw new ContractIngestError(413, "The mockup archive expands beyond the 50 MB limit");
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxUncompressedBytes) {
      throw new ContractIngestError(413, "The mockup archive expands beyond the 50 MB limit");
    }

    if (entryPath !== null) {
      if (localOffset + 30 > data.byteLength || u32(data, localOffset) !== LOCAL_SIGNATURE) {
        throw new ContractIngestError(422, "The zip entry header is corrupt");
      }
      const localNameLength = u16(data, localOffset + 26);
      const localExtraLength = u16(data, localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      if (dataStart + compressedSize > data.byteLength) {
        throw new ContractIngestError(422, "The zip entry data is truncated");
      }
      const compressed = data.subarray(dataStart, dataStart + compressedSize);
      let content: Uint8Array;
      if (method === 0) {
        if (compressed.byteLength !== uncompressedSize) {
          throw new ContractIngestError(422, "Stored zip entry size does not match");
        }
        content = new Uint8Array(compressed);
      } else if (method === 8) {
        try {
          content = new Uint8Array(
            inflateRawSync(compressed, { maxOutputLength: maxUncompressedBytes + 1 }),
          );
        } catch {
          throw new ContractIngestError(422, "The compressed zip entry could not be read");
        }
        if (content.byteLength !== uncompressedSize) {
          throw new ContractIngestError(422, "Compressed zip entry size does not match");
        }
      } else {
        throw new ContractIngestError(422, `Unsupported zip compression method ${method}`);
      }
      entries.push({ path: entryPath, data: content });
    }

    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

function externalReferences(entries: readonly MockupEntry[]): string[] {
  const references = new Set<string>();
  for (const entry of entries) {
    if (!/\.(html|css|js|mjs|json|svg)$/i.test(entry.path)) {
      continue;
    }
    const text = new TextDecoder().decode(entry.data);
    for (const match of text.matchAll(/https?:\/\/[^\s"'<>)]+/gi)) {
      const found = match[0].replace(/[.,;]+$/, "");
      references.add(found);
    }
  }
  return [...references].slice(0, 50);
}

export function inspectMockupZip(data: Uint8Array): {
  digest: string;
  entries: MockupEntry[];
  manifestRaw: unknown;
  warnings: string[];
} {
  const entries = readZipEntries(data);
  const index = entries.find((entry) => entry.path === "index.html");
  if (!index) {
    throw new ContractIngestError(422, "The mockup archive needs a root index.html");
  }
  const manifestEntry = entries.find((entry) => entry.path === "nyawit-design.json");
  if (!manifestEntry) {
    throw new ContractIngestError(422, "The mockup archive needs nyawit-design.json");
  }
  let manifestRaw: unknown;
  try {
    manifestRaw = JSON.parse(new TextDecoder().decode(manifestEntry.data));
  } catch {
    throw new ContractIngestError(422, "nyawit-design.json must be valid JSON");
  }
  const references = externalReferences(entries);
  return {
    digest: sha256Of(data),
    entries,
    manifestRaw,
    warnings:
      references.length > 0
        ? references.map((url) => `External reference: ${url}`)
        : [],
  };
}

export async function writeMockupBundle(
  rootDir: string,
  digest: string,
  entries: readonly MockupEntry[],
): Promise<string> {
  const root = resolve(rootDir);
  const target = resolve(root, digest);
  if (!target.startsWith(`${root}/`)) {
    throw new ContractIngestError(422, "Invalid mockup digest path");
  }
  const temp = `${target}.tmp-${crypto.randomUUID()}`;
  try {
    await mkdir(temp, { recursive: true });
    for (const entry of entries) {
      const destination = resolve(temp, entry.path);
      if (!destination.startsWith(`${temp}/`)) {
        throw new ContractIngestError(422, `Unsafe archive path: ${entry.path}`);
      }
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, entry.data);
    }
    await mkdir(root, { recursive: true });
    try {
      await rename(temp, target);
    } catch {
      const existing = await Bun.file(join(target, "index.html")).exists();
      await rm(temp, { recursive: true, force: true }).catch(() => undefined);
      if (!existing) {
        throw new ContractIngestError(500, "Could not store the mockup bundle");
      }
    }
  } catch (error) {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
    if (error instanceof ContractIngestError) {
      throw error;
    }
    throw new ContractIngestError(500, "Could not store the mockup bundle");
  }
  return target;
}
