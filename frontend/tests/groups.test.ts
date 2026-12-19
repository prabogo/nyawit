import { describe, expect, it } from "bun:test";

import {
  DEFAULT_PORTAL_GROUPS,
  isPortalMember,
  parseGroups,
  resolvePortalGroups,
} from "../src/lib/groups";

describe("portal groups", () => {
  it("splits and trims a comma-separated list", () => {
    expect(parseGroups("nyawit-admins, qa-leads ,")).toEqual([
      "nyawit-admins",
      "qa-leads",
    ]);
  });

  it("defaults to the blueprint group when unset or blank", () => {
    expect(resolvePortalGroups(undefined)).toEqual(DEFAULT_PORTAL_GROUPS);
    expect(resolvePortalGroups("")).toEqual(DEFAULT_PORTAL_GROUPS);
    expect(resolvePortalGroups("  , ")).toEqual(DEFAULT_PORTAL_GROUPS);
  });

  it("honours a configured group list", () => {
    expect(resolvePortalGroups("qa-leads")).toEqual(["qa-leads"]);
  });

  it("accepts a member of the required group", () => {
    expect(isPortalMember(["nyawit-admins"], ["nyawit-admins"])).toBe(true);
    expect(isPortalMember(["other", "qa-leads"], ["qa-leads"])).toBe(true);
  });

  it("rejects users with no groups, other groups, or undefined", () => {
    expect(isPortalMember(undefined, ["nyawit-admins"])).toBe(false);
    expect(isPortalMember([], ["nyawit-admins"])).toBe(false);
    expect(isPortalMember(["nyawit-testers"], ["nyawit-admins"])).toBe(false);
  });

  it("matches group names exactly (no substring or case folding)", () => {
    expect(isPortalMember(["nyawit-admins-extra"], ["nyawit-admins"])).toBe(
      false,
    );
    expect(isPortalMember(["NYAWIT-ADMINS"], ["nyawit-admins"])).toBe(false);
  });
});
