import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { requireAuth } from "../middleware/auth";
import {
  createPortalMcpServer,
  type PortalMcpDeps,
} from "../lib/mcp-server";
import { actorOf } from "../lib/credential";
import type { AppBindings, VerifyToken } from "../types";

export function mcpRoutes(
  verifyToken: VerifyToken,
  deps: Omit<PortalMcpDeps, "actor" | "user">,
  portalGroups: readonly string[],
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  const guard = requireAuth(verifyToken, portalGroups);

  routes.post("/mcp", guard, async (c) => {
    const actor = actorOf(c.get("user"));
    const server = createPortalMcpServer({ ...deps, actor, user: c.get("user") });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    await server.connect(transport);

    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      await server.close();
    }
  });

  routes.all("/mcp", (c) => {
    c.header("Allow", "POST");
    throw new HTTPException(405, {
      message: "Use POST for the stateless MCP endpoint",
    });
  });

  return routes;
}
