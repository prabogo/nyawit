import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  putObject,
  readObject,
  removeObject,
  sha256Of,
} from "../src/lib/object-store";

describe("object store", () => {
  it("writes content-addressed objects once and reads them back", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nyawit-objects-"));
    try {
      const data = new TextEncoder().encode("screenshot-bytes");
      const first = await putObject({ dir }, data);
      const second = await putObject({ dir }, data);

      expect(first.sha256).toBe(sha256Of(data));
      expect(first.storagePath).toContain(first.sha256);
      expect(first.created).toBe(true);
      expect(second.created).toBe(false);
      expect(second.storagePath).toBe(first.storagePath);

      const read = await readObject({ dir }, first.storagePath);
      expect(read?.toString()).toBe("screenshot-bytes");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects paths outside the storage root and removes objects", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nyawit-objects-"));
    try {
      const stored = await putObject({ dir }, new Uint8Array([1, 2, 3]));
      expect(await readObject({ dir }, "../outside")).toBeNull();
      expect(await readObject({ dir }, null)).toBeNull();

      await removeObject({ dir }, stored.storagePath);
      expect(await readObject({ dir }, stored.storagePath)).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
