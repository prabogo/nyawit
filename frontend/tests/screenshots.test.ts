import { describe, expect, it } from "bun:test";

import { screenshotCaption, stepScreenshotIndex } from "../src/lib/screenshots";

describe("screenshot captions", () => {
  it("names the command for step screenshots", () => {
    expect(screenshotCaption({ phase: "step", command: "click" })).toBe(
      "After click",
    );
  });

  it("falls back to the phase label for other screenshots", () => {
    expect(screenshotCaption({ phase: "before", command: null })).toBe(
      "Before the test",
    );
    expect(screenshotCaption({ phase: "after", command: null })).toBe(
      "After the test",
    );
    expect(screenshotCaption({ phase: "failure", command: "click" })).toBe(
      "At the failure",
    );
  });
});

describe("screenshot viewer navigation", () => {
  it("wraps to the last image when stepping before the first", () => {
    expect(stepScreenshotIndex(0, 3, -1)).toBe(2);
  });

  it("wraps to the first image when stepping past the last", () => {
    expect(stepScreenshotIndex(2, 3, 1)).toBe(0);
  });

  it("steps through the middle of the gallery", () => {
    expect(stepScreenshotIndex(1, 3, 1)).toBe(2);
    expect(stepScreenshotIndex(1, 3, -1)).toBe(0);
  });

  it("stays at zero when there are no screenshots", () => {
    expect(stepScreenshotIndex(0, 0, 1)).toBe(0);
  });
});
