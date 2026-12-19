import Link from "next/link";
import type { Metadata } from "next";

import { fetchEnvironments } from "@/lib/backend";
import { fetchE2eFlowCandidates } from "@/lib/flow-api";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { ManagementPageShell, ManagementSection } from "@/components/suite-page";
import { Notice } from "@/components/management";
import { FlowForm } from "@/components/flows";

import { saveE2eFlowAction } from "../actions";

export const metadata: Metadata = {
  title: "New E2E flow",
};

export const dynamic = "force-dynamic";

export default async function NewFlowPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const [candidatesResult, envResult] = await Promise.all([
    fetchE2eFlowCandidates(session.accessToken),
    fetchEnvironments(session.accessToken),
  ]);
  const environments = envResult.ok ? envResult.data.environments : undefined;

  const candidates = candidatesResult.ok
    ? candidatesResult.data
    : { suites: [], specs: [] };

  const hasSpecs = candidates.specs.length > 0;

  return (
    <ManagementPageShell
      session={session}
      section="flows"
      trailing="New flow"
      title="New E2E flow"
      description="Specs, run in order."
      actions={
        <Button asChild variant="outline">
          <Link href="/dashboard/flows">All flows</Link>
        </Button>
      }
      error={params.error ?? (candidatesResult.ok ? undefined : candidatesResult.error)}
    >
      {!hasSpecs ? (
        <Notice className="mt-4">
          No specs yet. Create a{" "}
          <Link
            href="/dashboard/specs/builder"
            className="font-medium underline underline-offset-2"
          >
            Spec
          </Link>{" "}
          first.
        </Notice>
      ) : null}

      <ManagementSection title="Flow">
        <FlowForm
          action={saveE2eFlowAction}
          environments={environments}
          candidates={candidates}
          redirectTo="/dashboard/flows/new"
          submitLabel="Create flow"
        />
      </ManagementSection>
    </ManagementPageShell>
  );
}
