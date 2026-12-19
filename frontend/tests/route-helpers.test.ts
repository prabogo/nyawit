import { describe, expect, it, mock } from "bun:test";

let currentAuth = {
  authenticated: false,
  accessToken: null as string | null,
  username: "user",
  groups: [] as string[],
  localMode: false,
};

mock.module("../src/server/portal-auth", () => ({
  getPortalAuth: async () => currentAuth,
}));

const { jsonResult, requireRouteToken, upstreamResponse } = await import(
  "../src/server/route-helpers"
);

describe("route helpers", () => {
  it("returns 401 when unauthenticated", async () => {
    currentAuth = { ...currentAuth, authenticated: false, accessToken: null };
    await expect(requireRouteToken()).resolves.toEqual({
      ok: false,
      status: 401,
      message: "Unauthorized",
    });
  });

  it("returns 403 for a signed-in non-member", async () => {
    currentAuth = {
      authenticated: true,
      accessToken: "token",
      username: "user",
      groups: [],
      localMode: false,
    };
    await expect(requireRouteToken()).resolves.toEqual({
      ok: false,
      status: 403,
      message: "Not a portal member",
    });
  });

  it("returns the access token for a member and for local mode", async () => {
    currentAuth = {
      authenticated: true,
      accessToken: "token",
      username: "user",
      groups: ["nyawit-admins"],
      localMode: false,
    };
    await expect(requireRouteToken()).resolves.toEqual({
      ok: true,
      accessToken: "token",
    });

    currentAuth = {
      authenticated: true,
      accessToken: "local-token",
      username: "Local user",
      groups: [],
      localMode: true,
    };
    await expect(requireRouteToken()).resolves.toEqual({
      ok: true,
      accessToken: "local-token",
    });
  });

  it("wraps successful results with no-store caching", async () => {
    const response = jsonResult({ ok: true, data: { value: 1 } });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ value: 1 });
  });

  it("wraps failures with their status or a bad-gateway fallback", async () => {
    const explicit = jsonResult({ ok: false, error: "Nope", status: 404 });
    expect(explicit.status).toBe(404);
    expect(await explicit.json()).toEqual({ error: "Nope" });

    const fallback = jsonResult({ ok: false, error: "Boom" });
    expect(fallback.status).toBe(502);
  });

  it("proxies upstream headers and defaults", async () => {
    const upstream = new Response("body", {
      headers: {
        "content-type": "application/custom",
        "content-length": "4",
        "content-disposition": "inline; filename=x",
        "x-extra": "yes",
      },
    });
    const proxied = upstreamResponse(upstream, {
      contentType: "application/octet-stream",
      cacheControl: "private, max-age=60",
      contentDisposition: "attachment",
      forwardHeaders: ["x-extra", "x-missing"],
    });
    expect(proxied.headers.get("content-type")).toBe("application/custom");
    expect(proxied.headers.get("content-length")).toBe("4");
    expect(proxied.headers.get("content-disposition")).toBe("inline; filename=x");
    expect(proxied.headers.get("x-extra")).toBe("yes");
    expect(proxied.headers.get("cache-control")).toBe("private, max-age=60");
    expect(await proxied.text()).toBe("body");

    const bare = upstreamResponse(new Response("x"), {
      contentType: "image/png",
      cacheControl: "no-store",
      contentDisposition: "attachment",
      forwardHeaders: ["x-extra"],
    });
    expect(bare.headers.get("content-type")).toBe("image/png");
    expect(bare.headers.get("content-disposition")).toBe("attachment");
  });
});
