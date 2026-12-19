import { describe, expect, it } from "bun:test";

import {
  DEFAULT_STAGE,
  STAGE_LABELS,
  normaliseStage,
  expectationForStage,
  stageDescription,
  stageLabel,
  stageOptions,
} from "../src/lib/stage";

describe("stage helpers", () => {
  it("labels the three stages and their expectations", () => {
    expect(STAGE_LABELS.red).toBe("Red");
    expect(stageLabel("green")).toBe("Green");
    expect(stageLabel("refactor")).toBe("Refactor");
    expect(stageDescription("red")).toContain("fail");
    expect(stageOptions().map((option) => option.value)).toEqual([
      "red",
      "green",
      "refactor",
    ]);
  });

  it("falls back to green for missing or unknown values", () => {
    expect(DEFAULT_STAGE).toBe("green");
    expect(normaliseStage(undefined)).toBe("green");
    expect(normaliseStage("blue")).toBe("green");
    expect(stageLabel(null)).toBe("Green");
  });

  it("judges a run against the stage", () => {
    expect(expectationForStage("red", "failed")).toBe("met");
    expect(expectationForStage("red", "passed")).toBe("unmet");
    expect(expectationForStage("green", "passed")).toBe("met");
    expect(expectationForStage("refactor", "failed")).toBe("unmet");
    expect(expectationForStage("red", "cancelled")).toBe("not_applicable");
    expect(expectationForStage("green", "unavailable")).toBe("not_applicable");
  });
});