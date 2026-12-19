import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { fetchEnvironments } from "@/lib/backend";
import { fetchE2eFlow, fetchE2eFlowCandidates } from "@/lib/flow-api";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { ManagementPageShell, ManagementSection } from "@/components/suite-page";
import { FlowForm } from "@/components/flows";

import { deleteE2eFlowAction, saveE2eFlowAction } from "../../actions";

export const metadata: Metadata = {
  title: "Edit E2E flow",
};

export const dynamic = "force-dynamic";

export default async function EditFlowPage({
  params,
  searchParams,
}: {
  params: Promise<{ flowId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await requirePortalSession();
  const { flowId } = await params;
  const query = await searchParams;

  const flowResult = await fetchE2eFlow(session.accessToken, flowId);
  if (!flowResult.ok) {
    if (flowResult.status === 404) {
      notFound();
    }
    return (
      <ManagementPageShell
        session={session}
        section="flows"
        title="Edit flow"
        error={flowResult.error}
      >
        {null}
      </ManagementPageShell>
    );
  }

  const flow = flowResult.data;

  const [candidatesResult, envResult] = await Promise.all([
    fetchE2eFlowCandidates(session.accessToken),
    fetchEnvironments(session.accessToken),
  ]);
  const environments = envResult.ok ? envResult.data.environments : undefined;

  const candidates = candidatesResult.ok
    ? candidatesResult.data
    : { suites: [], specs: [] };

  const flowHref = `/dashboard/flows/${encodeURIComponent(flow.id)}`;

  return (
    <ManagementPageShell
      session={session}
      section="flows"
      trailing={flow.name}
      title={`Edit ${flow.name}`}
      description={
        <span className="font-mono text-xs">
          {flow.key} · {flow.steps.length} step{flow.steps.length === 1 ? "" : "s"}
        </span>
      }
      actions={
        <Button asChild variant="outline">
          <Link href={flowHref}>Back to flow</Link>
        </Button>
      }
      error={query.error ?? (candidatesResult.ok ? undefined : candidatesResult.error)}
    >
      <ManagementSection title="Configuration">
        <FlowForm
          action={saveE2eFlowAction}
          flow={flow}
          environments={environments}
          candidates={candidates}
          redirectTo={`/dashboard/flows/${encodeURIComponent(flow.id)}/edit`}
          submitLabel="Save flow"
        />
      </ManagementSection>

      <ManagementSection title="Danger zone" tone="danger">
        <form action={deleteE2eFlowAction} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="flowId" value={flow.id} />
          <SubmitButton variant="outline" pendingLabel="Deleting…">
            Delete flow
          </SubmitButton>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Run history stays readable.
          </p>
        </form>
      </ManagementSection>
    </ManagementPageShell>
  );
}
