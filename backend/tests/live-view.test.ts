import { describe, expect, it } from "bun:test";

import { liveViewUrl, loadEnv } from "../src/config";

function env(overrides: Record<string, string> = {}) {
  return loadEnv({
    OIDC_ISSUER: "https://auth.example.com/application/o/nyawit/",
    OIDC_CLIENT_ID: "nyawit",
    DATABASE_URL: "postgres://nyawit:nyawit@localhost:5432/nyawit",
    ...overrides,
  });
}

describe("live viewer URL", () => {
  it("is null without a public URL", () => {
    expect(liveViewUrl(env())).toBeNull();
  });

  it("builds a self-connecting, view-only noVNC URL", () => {
    const raw = liveViewUrl(
      env({ LIVE_PUBLIC_URL: "http://localhost:6080" }),
    );
    expect(raw).not.toBeNull();

    const url = new URL(raw!);
    expect(url.pathname).toBe("/vnc.html");
    expect(url.searchParams.get("autoconnect")).toBe("true");
    expect(url.searchParams.get("view_only")).toBe("true");
    expect(url.searchParams.get("resize")).toBe("scale");
    expect(url.searchParams.get("reconnect")).toBe("true");
    expect(url.searchParams.get("password")).toBeNull();
  });

  it("keeps an explicit vnc.html path", () => {
    const raw = liveViewUrl(
      env({ LIVE_PUBLIC_URL: "https://qa.example.com/live/vnc.html" }),
    );
    expect(new URL(raw!).pathname).toBe("/live/vnc.html");
  });

  it("carries the VNC password when one is configured", () => {
    const raw = liveViewUrl(
      env({
        LIVE_PUBLIC_URL: "http://localhost:6080",
        LIVE_VNC_PASSWORD: "p@ss word",
      }),
    );
    expect(new URL(raw!).searchParams.get("password")).toBe("p@ss word");
  });
});
