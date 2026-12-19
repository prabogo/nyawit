import { describe, expect, it } from "bun:test";

import {
  filterOptions,
  matchesQuery,
  type ComboboxOption,
} from "../src/lib/combobox";

const OPTIONS: ComboboxOption[] = [
  { value: "api", label: "API / service", keywords: "backend" },
  { value: "web", label: "Web app" },
  { value: "cli", label: "CLI / worker" },
];

describe("matchesQuery", () => {
  it("matches everything for a blank query", () => {
    expect(matchesQuery(OPTIONS[0]!, "")).toBe(true);
    expect(matchesQuery(OPTIONS[0]!, "   ")).toBe(true);
  });

  it("matches case-insensitive substrings of the label", () => {
    expect(matchesQuery(OPTIONS[1]!, "WEB")).toBe(true);
    expect(matchesQuery(OPTIONS[1]!, "app")).toBe(true);
  });

  it("matches keywords that are not part of the label", () => {
    expect(matchesQuery(OPTIONS[0]!, "backend")).toBe(true);
  });

  it("falls back to a subsequence, so initials find a row", () => {
    expect(matchesQuery(OPTIONS[0]!, "apismoke")).toBe(false);
    expect(matchesQuery({ value: "x", label: "API smoke test" }, "ast")).toBe(true);
  });

  it("does not match unrelated text", () => {
    expect(matchesQuery(OPTIONS[1]!, "zzz")).toBe(false);
  });
});

describe("filterOptions", () => {
  it("keeps the caller's order", () => {
    expect(filterOptions(OPTIONS, "").map((option) => option.value)).toEqual([
      "api",
      "web",
      "cli",
    ]);
  });

  it("returns a copy, so a caller cannot mutate the catalogue", () => {
    const filtered = filterOptions(OPTIONS, "");
    filtered.pop();
    expect(OPTIONS).toHaveLength(3);
  });

  it("narrows to the matches only", () => {
    expect(filterOptions(OPTIONS, "web").map((option) => option.value)).toEqual(["web"]);
  });
});
