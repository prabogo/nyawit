import { afterEach, describe, expect, it } from "bun:test";

import {
  backendUrl,
  handleBackendFailure,
  mapResult,
  queryString,
  requestBackendResponse,
  requestJson,
} from "../src/lib/api-client";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
) {
  globalThis.fetch = handler as typeof fetch;
}

describe("api client", () => {
  it("builds escaped-free backend URLs", () => {
    expect(backendUrl("/api/ping")).toEndWith("/api/ping");
  });

  it("turns backend problems into errors", async () => {
    const detail = await handleBackendFailure(
      new Response(JSON.stringify({ detail: "Nope" }), { status: 400 }),
    );
    expect(detail).toEqual({ status: 400, error: "Nope" });

    const fallback = await handleBackendFailure(new Response("no body", { status: 500 }));
    expect(fallback.error).toBe("Backend responded with 500");
  });

  it("sends JSON, returns JSON and handles delete-style 204 responses", async () => {
    let seen: RequestInit | undefined;
    mockFetch(async (_input, init) => {
      seen = init;
      return Response.json({ ok: true });
    });

    const result = await requestJson<{ ok: boolean }>("token", "/api/test", {
      method: "POST",
      body: { name: "x" },
      timeoutMs: 100,
    });
    expect(result).toEqual({ ok: true, data: { ok: true } });
    expect(seen?.method).toBe("POST");
    expect(new Headers(seen?.headers).get("content-type")).toBe("application/json");
    expect(seen?.body).toBe('{"name":"x"}');

    mockFetch(async () => new Response(null, { status: 204 }));
    await expect(requestJson("token", "/api/test", { method: "DELETE" })).resolves.toEqual({
      ok: true,
      data: undefined,
    });
  });

  it("returns transport, backend and invalid-json failures", async () => {
    mockFetch(async () => {
      throw new Error("offline");
    });
    expect(await requestJson("token", "/api/test")).toEqual({ ok: false, error: "offline" });

    mockFetch(async () => {
      throw "string failure";
    });
    expect(await requestJson("token", "/api/test")).toEqual({
      ok: false,
      error: "Unknown error",
    });

    mockFetch(async () => new Response(JSON.stringify({ detail: "bad" }), { status: 422 }));
    expect(await requestJson("token", "/api/test")).toEqual({
      ok: false,
      error: "bad",
      status: 422,
    });

    mockFetch(async () => new Response("not-json", { status: 200 }));
    expect((await requestJson("token", "/api/test")).ok).toBe(false);
  });

  it("requests raw responses for file endpoints", async () => {
    mockFetch(async () => {
      throw new Error("offline");
    });
    expect(await requestBackendResponse("token", "/api/file")).toBeNull();

    mockFetch(async () => new Response("missing", { status: 404 }));
    expect(await requestBackendResponse("token", "/api/file")).toBeNull();

    mockFetch(async () => new Response("file", { status: 200 }));
    const response = await requestBackendResponse("token", "/api/file");
    expect(await response?.text()).toBe("file");
  });

  it("maps successful results and passes failures through", () => {
    expect(mapResult({ ok: true, data: { value: 1 } }, (data) => data.value)).toEqual({
      ok: true,
      data: 1,
    });
    const failed = { ok: false as const, error: "no" };
    expect(mapResult(failed, () => 1)).toBe(failed);
  });

  it("builds query strings from defined non-empty values", () => {
    expect(queryString({})).toBe("");
    expect(queryString({ a: undefined, b: null, c: "", d: false, e: 0 })).toBe(
      "?d=false&e=0",
    );
    expect(queryString({ search: "a b" })).toBe("?search=a+b");
  });
});
