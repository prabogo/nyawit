import { describe, expect, it } from "bun:test";

import { extensionOf, safeFileName } from "../src/lib/asset-store";
import {
  assetIdsInMetadata,
  assetIdsInTest,
} from "../src/lib/spec-blueprint-model";

describe("asset file names", () => {
  it("keeps the base name only", () => {
    expect(safeFileName("../../etc/passwd.pdf")).toBe("passwd.pdf");
    expect(safeFileName("C:\\temp\\receipt.png")).toBe("C-temp-receipt.png");
  });

  it("replaces unsafe characters and keeps an extension", () => {
    expect(safeFileName("my receipt (final).pdf")).toBe("my-receipt-final-.pdf");
    expect(extensionOf("Receipt.PDF")).toBe("pdf");
  });
});

describe("scenario asset references", () => {
  it("collects unique upload asset ids", () => {
    expect(
      assetIdsInTest({
        type: "ui-scenario",
        title: "Upload",
        steps: [
          {
            action: "uploadFile",
            strategy: "label",
            target: "Receipt",
            value: "",
            present: true,
            assetId: "asset_1",
          },
          {
            action: "uploadFile",
            strategy: "label",
            target: "Receipt",
            value: "",
            present: true,
            assetId: "asset_1",
          },
          {
            action: "click",
            strategy: "testid",
            target: "send",
            value: "",
            present: true,
          },
        ],
      }),
    ).toEqual(["asset_1"]);
  });

  it("reads metadata.assets and ignores other shapes", () => {
    expect(assetIdsInMetadata({ assets: ["a", "a", "b", 3] })).toEqual(["a", "b"]);
    expect(assetIdsInMetadata({ assets: "a" })).toEqual([]);
    expect(assetIdsInMetadata({})).toEqual([]);
  });
});
