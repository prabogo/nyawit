import { describe, expect, it } from "bun:test";

import {
  DEFAULT_STAGE,
  STAGES,
  expectedStatusForStage,
  isStage,
  normaliseStage,
  runMeetsStage,
  expectationForStage,
} from "../src/lib/stage";

describe("stages", () => {
  it("keeps the three ordered stages and defaults to green", () => {
    expect(STAGES).toEqual(["red", "green", "refactor"]);
    expect(DEFAULT_STAGE).toBe("green");
    expect(isStage("red")).toBe(true);
    expect(isStage("green")).toBe(true);
    expect(isStage("refactor")).toBe(true);
    expect(isStage("blue")).toBe(false);
  });

  it("normalises anything unknown to the default stage", () => {
    expect(normaliseStage("red")).toBe("red");
    expect(normaliseStage("REFACTOR")).toBe("green");
    expect(normaliseStage(null)).toBe("green");
    expect(normaliseStage(42)).toBe("green");
  });

  it("expects a failing test in red and a passing test after it", () => {
    expect(expectedStatusForStage("red")).toBe("failed");
    expect(expectedStatusForStage("green")).toBe("passed");
    expect(expectedStatusForStage("refactor")).toBe("passed");
  });

  it("reads a red run as met only when the test failed", () => {
    expect(expectationForStage("red", "failed")).toBe("met");
    expect(expectationForStage("red", "passed")).toBe("unmet");
    expect(expectationForStage("red", "errored")).toBe("unmet");
    expect(expectationForStage("red", "cancelled")).toBe("not_applicable");
    expect(expectationForStage("red", "unavailable")).toBe("not_applicable");
    expect(expectationForStage("red", "running")).toBe("not_applicable");
  });

  it("reads green and refactor as met only when the test passed", () => {
    for (const stage of ["green", "refactor"] as const) {
      expect(expectationForStage(stage, "passed")).toBe("met");
      expect(expectationForStage(stage, "failed")).toBe("unmet");
      expect(expectationForStage(stage, "errored")).toBe("unmet");
    }
  });

  it("exposes a boolean helper for the expectation", () => {
    expect(runMeetsStage("red", "failed")).toBe(true);
    expect(runMeetsStage("red", "passed")).toBe(false);
    expect(runMeetsStage("green", "passed")).toBe(true);
    expect(runMeetsStage("refactor", "failed")).toBe(false);
  });
});