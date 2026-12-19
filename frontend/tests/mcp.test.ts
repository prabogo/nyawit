import { describe, expect, it } from "bun:test";

import {
  apiTokenStatus,
  MCP_TOOL_GROUPS,
  mcpClientConfig,
  mcpEndpoint,
  mcpInitCommand,
  prettyJson,
} from "../src/lib/mcp";

describe("MCP tool catalog", () => {
  const names = MCP_TOOL_GROUPS.flatMap((group) => group.tools);

  it("advertises verify_change as the single cycle entry point", () => {
    expect(names).toContain("verify_change");
    expect(names).toHaveLength(22);
  });

  it("omits destructive and redundant admin tools", () => {
    for (const removed of [
      "get_suite",
      "delete_suite",
      "get_spec_flake",
      "delete_spec",
      "delete_flow",
      "cancel_spec_run",
      "cancel_flow_run",
      "list_runs",
      "delete_run",
      "list_flow_runs",
      "get_flow_run",
      "delete_flow_run",
      "runner_status",
      "start_test_cycle",
      "run_test_stage",
      "get_test_cycle",
      "list_test_cycles",
      "get_test_status",
      "abandon_test_cycle",
      "list_signoffs",
      "get_signoff",
    ]) {
      expect(names).not.toContain(removed);
    }
  });

  it("gives every group a title and at least one tool", () => {
    for (const group of MCP_TOOL_GROUPS) {
      expect(group.title.length).toBeGreaterThan(0);
      expect(group.tools.length).toBeGreaterThan(0);
    }
  });
});

describe("MCP endpoint", () => {
  it("appends /mcp to the public backend URL", () => {
    expect(mcpEndpoint("http://localhost:8080")).toBe("http://localhost:8080/mcp");
  });

  it("does not double the slash when the base has a trailing one", () => {
    expect(mcpEndpoint("https://api.example.test/")).toBe(
      "https://api.example.test/mcp",
    );
  });
});

describe("API token status", () => {
  it("is active until a revocation timestamp exists", () => {
    expect(apiTokenStatus({ revokedAt: null })).toBe("active");
    expect(apiTokenStatus({ revokedAt: "2026-01-01T00:00:00.000Z" })).toBe("revoked");
  });
});

describe("MCP client config", () => {
  it("points at the endpoint with a token placeholder", () => {
    const config = mcpClientConfig("http://localhost:8080/mcp");

    expect(config.mcpServers["nyawit"]).toEqual({
      type: "http",
      url: "http://localhost:8080/mcp",
      headers: { Authorization: "Bearer <token>" },
    });
  });

  it("renders valid JSON for a copy-paste block", () => {
    const text = prettyJson(mcpClientConfig("http://localhost:8080/mcp", "nyawit_mcp_x"));

    expect(() => JSON.parse(text)).not.toThrow();
    expect(text).toContain('"Authorization": "Bearer nyawit_mcp_x"');
  });
});

describe("nyawit-init command", () => {
  it("passes the agent and endpoint to the CLI", () => {
    expect(mcpInitCommand("http://localhost:8080/mcp", "opencode")).toBe(
      "bunx nyawit-init --agents opencode --mcp-url http://localhost:8080/mcp",
    );
  });

  it("defaults to opencode", () => {
    expect(mcpInitCommand("http://localhost:8080/mcp")).toContain(
      "--agents opencode",
    );
  });
});
