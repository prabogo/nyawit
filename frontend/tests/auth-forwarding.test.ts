import { describe, expect, it } from "bun:test";

import { createForwardingFetch } from "../src/auth";

describe("createForwardingFetch", () => {
  it("sends the public host as X-Forwarded-Host", async () => {
    let seen: Headers | undefined;

    const original = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen = new Headers(init?.headers);
      return new Response("{}");
    }) as typeof globalThis.fetch;

    try {
      await createForwardingFetch("sso.example.com")( "http://idp-internal:9000/token/");
    } finally {
      globalThis.fetch = original;
    }

    expect(seen?.get("x-forwarded-host")).toBe("sso.example.com");
  });

  it("preserves headers that were already set", async () => {
    let seen: Headers | undefined;

    const original = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen = new Headers(init?.headers);
      return new Response("{}");
    }) as typeof globalThis.fetch;

    try {
      await createForwardingFetch("sso.example.com")("http://idp-internal:9000/token/", {
        method: "POST",
        headers: { authorization: "Basic abc", "content-type": "application/x-www-form-urlencoded" },
      });
    } finally {
      globalThis.fetch = original;
    }

    expect(seen?.get("authorization")).toBe("Basic abc");
    expect(seen?.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(seen?.get("x-forwarded-host")).toBe("sso.example.com");
  });

  it("includes the port when the public URL has one", async () => {
    let seen: Headers | undefined;

    const original = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen = new Headers(init?.headers);
      return new Response("{}");
    }) as typeof globalThis.fetch;

    try {
      await createForwardingFetch("localhost:9000")("http://idp-internal:9000/token/");
    } finally {
      globalThis.fetch = original;
    }

    expect(seen?.get("x-forwarded-host")).toBe("localhost:9000");
  });
});
