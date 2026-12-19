import { NextResponse } from "next/server";

import type { ApiResult } from "@/lib/api-client";
import { isPortalMember } from "@/lib/groups";
import { getPortalAuth } from "./portal-auth";

export type RouteAccess =
  | { ok: true; accessToken: string }
  | { ok: false; status: 401 | 403; message: string };

export async function requireRouteToken(): Promise<RouteAccess> {
  const auth = await getPortalAuth();
  if (!auth.authenticated || !auth.accessToken) {
    return { ok: false, status: 401, message: "Unauthorized" };
  }
  if (!auth.localMode && !isPortalMember(auth.groups)) {
    return { ok: false, status: 403, message: "Not a portal member" };
  }
  return { ok: true, accessToken: auth.accessToken };
}

export function jsonResult<T>(result: ApiResult<T>): NextResponse {
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status ?? 502 },
    );
  }
  return NextResponse.json(result.data, {
    headers: { "cache-control": "no-store" },
  });
}

export function upstreamResponse(
  upstream: Response,
  options: {
    contentType: string;
    cacheControl: string;
    contentDisposition?: string;
    forwardHeaders?: readonly string[];
  },
): Response {
  const headers = new Headers();
  headers.set(
    "content-type",
    upstream.headers.get("content-type") ?? options.contentType,
  );
  const length = upstream.headers.get("content-length");
  if (length) {
    headers.set("content-length", length);
  }
  const disposition =
    upstream.headers.get("content-disposition") ?? options.contentDisposition;
  if (disposition) {
    headers.set("content-disposition", disposition);
  }
  for (const name of options.forwardHeaders ?? []) {
    const value = upstream.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }
  headers.set("cache-control", options.cacheControl);
  return new Response(upstream.body, { status: 200, headers });
}
