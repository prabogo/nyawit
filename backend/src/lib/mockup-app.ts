import { Hono } from "hono";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";

import type { MockupConfig } from "../config";

const CONTENT_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  woff2: "font/woff2",
};

function contentTypeFor(path: string): string {
  const extension = path.toLowerCase().split(".").pop() ?? "";
  return CONTENT_TYPES[extension] ?? "application/octet-stream";
}

function mockupOrigin(publicUrl: string): string {
  try {
    return new URL(publicUrl).origin;
  } catch {
    return "http://localhost:8081";
  }
}

export function mockupHeaders(config: MockupConfig, path: string): Headers {
  const origin = mockupOrigin(config.publicUrl);
  const headers = new Headers();
  headers.set("content-type", contentTypeFor(path));
  headers.set(
    "content-security-policy",
    [
      "sandbox allow-scripts",
      "default-src 'none'",
      `style-src 'unsafe-inline' ${origin}`,
      `script-src ${origin}`,
      `img-src ${origin} data: blob:`,
      `font-src ${origin} data:`,
      "connect-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
      `frame-ancestors ${config.frameAncestors}`,
    ].join("; "),
  );
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  headers.set("cross-origin-resource-policy", "cross-origin");
  headers.set("cache-control", "public, max-age=31536000, immutable");
  return headers;
}

export function createMockupApp(config: MockupConfig): Hono {
  const app = new Hono();
  const root = resolve(config.dir);

  async function serve(c: { req: { path: string }; json: (body: unknown, status: number) => Response }) {
    const url = new URL(c.req.path, "http://mockups.local");
    const segments = url.pathname.split("/").filter((segment) => segment !== "");
    const digest = segments[0] ?? "";
    if (!/^[a-f0-9]{64}$/.test(digest)) {
      return c.json({ error: "Unknown mockup" }, 404);
    }
    let relative = segments.slice(1).join("/");
    try {
      relative = decodeURIComponent(relative);
    } catch {
      return c.json({ error: "Invalid mockup path" }, 400);
    }
    if (relative === "" || relative.endsWith("/")) {
      relative = `${relative}index.html`;
    }
    if (relative.includes("\0") || relative.split("/").some((part) => part === "..")) {
      return c.json({ error: "Invalid mockup path" }, 400);
    }
    const bundleRoot = resolve(root, digest);
    const target = resolve(bundleRoot, relative);
    if ((target !== bundleRoot && !target.startsWith(`${bundleRoot}${sep}`)) || !target.startsWith(`${root}${sep}`)) {
      return c.json({ error: "Invalid mockup path" }, 400);
    }
    let data: Buffer;
    try {
      data = await readFile(target);
    } catch {
      return c.json({ error: "Not found" }, 404);
    }
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: mockupHeaders(config, relative),
    });
  }

  app.get("/:digest/*", serve);
  app.get("/:digest", serve);
  app.get("/mockups/:digest/*", serve);
  app.get("/mockups/:digest", serve);
  return app;
}
