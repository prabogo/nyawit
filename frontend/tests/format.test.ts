import { describe, expect, it } from "bun:test";

import {
  formatBytes,
  formatDuration,
  formatElapsedClock,
  formatEnvBlock,
  labelFor,
  parseEnvBlock,
} from "../src/lib/format";

describe("format helpers", () => {
  it("formats durations and clocks", () => {
    expect(formatDuration(125_000)).toBe("2m 05s");
    expect(formatElapsedClock(65_000)).toBe("1:05");
  });

  it("formats bytes across units", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(2 * 1024 ** 2)).toBe("2.0 MB");
  });

  it("round-trips env blocks", () => {
    expect(parseEnvBlock(formatEnvBlock({ A: "1" }))).toEqual({ A: "1" });
  });

  it("looks up labels and keeps unknown values", () => {
    const options = [{ value: "a", label: "Alpha" }];
    expect(labelFor(options, null)).toBeNull();
    expect(labelFor(options, "a")).toBe("Alpha");
    expect(labelFor(options, "z")).toBe("z");
  });
});
