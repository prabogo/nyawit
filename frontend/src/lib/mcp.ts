import { publicBackendUrl } from "./env";

export const MCP_PATH = "/mcp";

export function mcpEndpoint(
  baseUrl: string = process.env.MCP_PUBLIC_URL ?? publicBackendUrl,
): string {
  return `${baseUrl.replace(/\/+$/, "")}${MCP_PATH}`;
}

export function mcpInitCommand(endpoint: string, agents = "opencode"): string {
  return `bunx nyawit-init --agents ${agents} --mcp-url ${endpoint}`;
}

export type McpToolGroup = {
  title: string;
  tools: readonly string[];
};

export const MCP_TOOL_GROUPS: readonly McpToolGroup[] = [
  {
    title: "Suites",
    tools: ["list_suites", "create_suite", "update_suite"],
  },
  {
    title: "Specs",
    tools: [
      "list_specs",
      "get_spec",
      "create_spec",
      "create_scenario",
      "update_spec",
    ],
  },
  {
    title: "Flows",
    tools: ["list_flows", "get_flow", "create_flow", "update_flow"],
  },
  {
    title: "Runs",
    tools: ["run_spec", "run_flow", "get_run"],
  },
  {
    title: "Verify",
    tools: ["verify_change"],
  },
  {
    title: "Contracts",
    tools: [
      "create_contract",
      "request_contract_review",
      "get_contract",
      "list_contracts",
      "get_contract_diff",
    ],
  },
  {
    title: "Evidence",
    tools: ["get_run_evidence"],
  },
];

export type ApiTokenSummary = {
  id: string;
  name: string;
  prefix: string;
  ownerSubject: string;
  ownerUsername: string | null;
  createdBy: string | null;
  createdAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export type ApiTokenStatus = "active" | "revoked";

export function apiTokenStatus(token: Pick<ApiTokenSummary, "revokedAt">): ApiTokenStatus {
  return token.revokedAt ? "revoked" : "active";
}

export function mcpClientConfig(
  endpoint: string,
  tokenPlaceholder = "<token>",
) {
  return {
    mcpServers: {
      "nyawit": {
        type: "http",
        url: endpoint,
        headers: {
          Authorization: `Bearer ${tokenPlaceholder}`,
        },
      },
    },
  };
}

export function prettyJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
