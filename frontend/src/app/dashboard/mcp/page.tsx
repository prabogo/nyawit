import type { Metadata } from "next";
import type { ReactNode } from "react";

import { formatRelativeTime } from "@/lib/dashboard";
import {
  apiTokenStatus,
  MCP_TOOL_GROUPS,
  mcpEndpoint,
  mcpInitCommand,
  type ApiTokenSummary,
} from "@/lib/mcp";
import { fetchApiTokens } from "@/lib/mcp-api";
import { requirePortalSession } from "@/server/session";
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
} from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { PortalPageShell } from "@/components/suite-page";
import { CreateApiTokenForm } from "@/components/mcp-token-form";

import { createApiTokenAction, revokeApiTokenAction } from "./actions";

export const metadata: Metadata = {
  title: "MCP",
};

export const dynamic = "force-dynamic";

const TOOL_GROUP_DESCRIPTIONS: Record<string, string> = {
  Suites: "Organize specs into suites.",
  Specs: "Author and maintain Playwright specs.",
  Flows: "Chain specs into multi-step journeys.",
  Runs: "Trigger ad-hoc runs and inspect results.",
  Verify: "Resolve a change and drive its red-green-refactor cycle in one call.",
  Contracts: "Freeze UI and API expectations before implementation.",
  Evidence: "Inspect the redacted run manifest.",
};

const totalTools = MCP_TOOL_GROUPS.reduce(
  (count, group) => count + group.tools.length,
  0,
);

export default async function McpPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; revoked?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;
  const endpoint = mcpEndpoint();
  const tokensResult = await fetchApiTokens(session.accessToken);
  const tokens = tokensResult.ok ? tokensResult.data : [];

  return (
    <PortalPageShell
      session={session}
      section="mcp"
      title="MCP"
      description="Let an AI coding agent author specs, verify changes and inspect evidence."
      error={params.error}
    >
      {params.revoked ? (
        <p className="mt-6 rounded-lg border border-success-200 bg-success-50 p-4 text-sm text-success-700 dark:border-success-900/60 dark:bg-success-900/20 dark:text-success-300">
          Token revoked. Clients using it are refused on their next request.
        </p>
      ) : null}

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card variant="filled">
          <CardHeader>
            <CardTitle className="text-base">Endpoint</CardTitle>
          </CardHeader>
          <CardBody className="space-y-3 pt-2">
            <CodeBlock>{endpoint}</CodeBlock>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              Streamable HTTP, stateless. Send the token as{" "}
              <code className="font-mono text-xs">Authorization: Bearer &lt;token&gt;</code>.
            </p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              The endpoint is the backend, not the dashboard. Replace the host with your
              deployment URL when the portal is not on localhost.
            </p>
          </CardBody>
        </Card>

        <Card variant="filled">
          <CardHeader>
            <CardTitle className="text-base">Create a token</CardTitle>
          </CardHeader>
          <CardBody className="pt-2">
            <CreateApiTokenForm action={createApiTokenAction} />
          </CardBody>
        </Card>
      </div>

      <Card variant="default" className="mt-6">
        <CardHeader>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <CardTitle className="text-base">Tokens</CardTitle>
            <span className="text-xs text-neutral-500 dark:text-neutral-400">
              {tokensResult.ok ? `${tokens.length} total` : "Unavailable"}
            </span>
          </div>
        </CardHeader>
        <CardBody>
          {!tokensResult.ok ? (
            <p className="text-sm text-warning-700 dark:text-warning-300">
              {tokensResult.error}
            </p>
          ) : tokens.length === 0 ? (
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              No tokens yet. Create one to connect an agent.
            </p>
          ) : (
            <TokenTable tokens={tokens} />
          )}
        </CardBody>
      </Card>

      <Card variant="default" className="mt-6">
        <CardHeader>
          <CardTitle className="text-base">Connect an agent</CardTitle>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Add the MCP config and the lean spec-to-test workflow in one step.
          </p>
        </CardHeader>
        <CardBody className="space-y-3">
          <CodeBlock>{mcpInitCommand(endpoint)}</CodeBlock>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Agent ids: <code className="font-mono">opencode</code>,{" "}
            <code className="font-mono">copilot</code>,{" "}
            <code className="font-mono">antigravity</code>,{" "}
            <code className="font-mono">claude-code</code>,{" "}
            <code className="font-mono">cursor</code>.
          </p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            The command prompts for the token and writes it into the agent&apos;s local
            config, which is added to <code className="font-mono">.gitignore</code>.
            Re-run it after a fresh clone to reconnect.
          </p>
        </CardBody>
      </Card>

      <Card variant="default" className="mt-6">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="text-base">Tools</CardTitle>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                Discover, author, verify_change, inspect. List before you write.
              </p>
            </div>
            <Badge variant="info">{totalTools} tools</Badge>
          </div>
        </CardHeader>
        <CardBody className="space-y-5 pt-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {MCP_TOOL_GROUPS.map((group) => (
              <section
                key={group.title}
                className="rounded-xl border border-neutral-200 bg-neutral-50/70 p-4 transition-colors dark:border-neutral-800 dark:bg-neutral-900/50"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-700 dark:text-neutral-300">
                      {group.title}
                    </h3>
                    <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                      {TOOL_GROUP_DESCRIPTIONS[group.title] ?? "Available MCP tools."}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-[11px] font-medium text-neutral-500 dark:border-neutral-700 dark:bg-neutral-950/60 dark:text-neutral-400">
                    {group.tools.length}
                  </span>
                </div>
                <ul className="mt-3 flex flex-wrap gap-1.5">
                  {group.tools.map((tool) => (
                    <li key={tool}>
                      <code className="inline-flex rounded-md border border-neutral-200 bg-white px-2 py-0.5 font-mono text-[11px] text-neutral-700 shadow-sm dark:border-neutral-700 dark:bg-neutral-950/60 dark:text-neutral-300">
                        {tool}
                      </code>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

          <section className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950/40">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-700 dark:text-neutral-300">
              Good to know
            </h3>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
              <ToolNote>
                For test-first work, author the spec with{" "}
                <InlineCode>create_scenario</InlineCode> or{" "}
                <InlineCode>create_spec</InlineCode>, then call{" "}
                <InlineCode>verify_change</InlineCode> with a commit/diff or explicit
                specs. Repeat until <InlineCode>verdict: met</InlineCode> and{" "}
                <InlineCode>definitionOfDone.passed: true</InlineCode>. Do not stop at
                green; sign-off stays a human decision.
              </ToolNote>
              <ToolNote>
                <InlineCode>verify_change</InlineCode> returns verdicts per spec,
                evidence digests, any failing HTTP call and the next action in one
                envelope. Use <InlineCode>get_run</InlineCode> and{" "}
                <InlineCode>get_run_evidence</InlineCode> only for deeper diagnosis.
              </ToolNote>
              <ToolNote>
                <InlineCode>run_spec</InlineCode> and <InlineCode>run_flow</InlineCode>{" "}
                are synchronous ad-hoc runs; <InlineCode>unavailable</InlineCode> means
                no runner is configured and is never a pass.
              </ToolNote>
              <ToolNote>
                Only agent-essential tools are exposed. Destructive and admin actions
                stay in the dashboard and REST API.{" "}
                <InlineCode>env</InlineCode> secret-like keys are encrypted at rest and
                returned as <InlineCode>[REDACTED]</InlineCode>; pass{" "}
                <InlineCode>[REDACTED]</InlineCode> back to keep the stored value.
              </ToolNote>
            </ul>
          </section>
        </CardBody>
      </Card>
    </PortalPageShell>
  );
}

function TokenTable({ tokens }: { tokens: readonly ApiTokenSummary[] }) {
  const now = new Date();

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          <tr>
            <th className="pb-2 pr-4 font-medium">Name</th>
            <th className="pb-2 pr-4 font-medium">Prefix</th>
            <th className="pb-2 pr-4 font-medium">Created</th>
            <th className="pb-2 pr-4 font-medium">Last used</th>
            <th className="pb-2 pr-4 font-medium">Status</th>
            <th className="pb-2 font-medium" />
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
          {tokens.map((token) => {
            const status = apiTokenStatus(token);
            return (
              <tr key={token.id}>
                <td className="py-3 pr-4 font-medium text-neutral-900 dark:text-neutral-100">
                  {token.name}
                </td>
                <td className="py-3 pr-4 font-mono text-xs text-neutral-600 dark:text-neutral-400">
                  {token.prefix}…
                </td>
                <td className="py-3 pr-4 text-neutral-600 dark:text-neutral-400">
                  {formatRelativeTime(token.createdAt, now)}
                </td>
                <td className="py-3 pr-4 text-neutral-600 dark:text-neutral-400">
                  {token.lastUsedAt ? formatRelativeTime(token.lastUsedAt, now) : "Never"}
                </td>
                <td className="py-3 pr-4">
                  <Badge variant={status === "active" ? "success" : "default"}>
                    {status === "active" ? "Active" : "Revoked"}
                  </Badge>
                </td>
                <td className="py-3 text-right">
                  {status === "active" ? (
                    <form action={revokeApiTokenAction}>
                      <input type="hidden" name="tokenId" value={token.id} />
                      <SubmitButton variant="danger" size="sm" pendingLabel="Revoking…">
                        Revoke
                      </SubmitButton>
                    </form>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-neutral-200 bg-neutral-50 p-3 font-mono text-xs leading-relaxed text-neutral-800 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
      <code>{children}</code>
    </pre>
  );
}

function ToolNote({ children }: { children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span
        aria-hidden="true"
        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary-400 dark:bg-primary-500"
      />
      <span>{children}</span>
    </li>
  );
}

function InlineCode({ children }: { children: string }) {
  return (
    <code className="rounded bg-neutral-100 px-1 py-0.5 font-mono text-[11px] text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
      {children}
    </code>
  );
}
