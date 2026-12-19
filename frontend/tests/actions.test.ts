import { describe, expect, it, mock } from "bun:test";

let currentAuth = {
  authenticated: false,
  accessToken: null as string | null,
  username: "user",
  groups: [] as string[],
  localMode: false,
};

mock.module("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));

mock.module("../src/server/portal-auth", () => ({
  getPortalAuth: async () => currentAuth,
}));

const { fail, redirectTarget, requirePortalToken } = await import(
  "../src/server/actions"
);

describe("server actions helpers", () => {
  it("returns the token for a portal member", async () => {
    currentAuth = {
      authenticated: true,
      accessToken: "token",
      username: "user",
      groups: ["nyawit-admins"],
      localMode: false,
    };
    await expect(requirePortalToken()).resolves.toBe("token");
  });

  it("allows local auth without group membership", async () => {
    currentAuth = {
      authenticated: true,
      accessToken: "local",
      username: "Local user",
      groups: [],
      localMode: true,
    };
    await expect(requirePortalToken()).resolves.toBe("local");
  });

  it("redirects unauthenticated requests to login", async () => {
    currentAuth = { ...currentAuth, authenticated: false, accessToken: null };
    await expect(requirePortalToken()).rejects.toThrow("redirect:/login");
  });

  it("redirects non-members to unauthorized", async () => {
    currentAuth = {
      authenticated: true,
      accessToken: "token",
      username: "user",
      groups: [],
      localMode: false,
    };
    await expect(requirePortalToken()).rejects.toThrow("redirect:/unauthorized");
  });

  it("fails to a path with the right separator", () => {
    expect(() => fail("/dashboard", "broken")).toThrow(
      "redirect:/dashboard?error=broken",
    );
    expect(() => fail("/dashboard?tab=1", "broken")).toThrow(
      "redirect:/dashboard?tab=1&error=broken",
    );
  });

  it("returns safe redirect targets", () => {
    const form = new FormData();
    form.set("redirectTo", "/dashboard/flows");
    expect(redirectTarget(form, "/fallback")).toBe("/dashboard/flows");
    form.set("redirectTo", "https://evil.example");
    expect(redirectTarget(form, "/fallback")).toBe("/fallback");
    expect(redirectTarget(new FormData(), "/fallback")).toBe("/fallback");
  });
});
