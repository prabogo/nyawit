import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { fetchCatalog, fetchRun, fetchRunEvidence, fetchSignoffs, type Catalog } from "@/lib/backend";
import { FALLBACK_CATALOG, type CatalogOptions } from "@/lib/suite";
import { requirePortalSession } from "@/server/session";
import { Button, Card as UiCard, CardBody } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { PortalPageShell } from "@/components/suite-page";
import { RunReport } from "@/components/suites";
import { RunStatusBadge } from "@/components/suite-badges";
import { ExpectationBadge, StageBadge } from "@/components/stage-badges";
import { EnvironmentBadge } from "@/components/environment-badge";
import { EvidenceTrust } from "@/components/evidence";

import {
  deleteRunAction,
  signoffRunAction,
  supersedeSignoffAction,
} from "../../actions";

export const metadata: Metadata = {
  title: "Run",
};

export const dynamic = "force-dynamic";

export default async function RunPage({
  params,
  searchParams,
}: {
  params: Promise<{ runId: string }>;
  searchParams: Promise<{ signoff?: string }>;
}) {
  const session = await requirePortalSession();
  const { runId } = await params;
  const query = await searchParams;

  const [runResult, catalogResult] = await Promise.all([
    fetchRun(session.accessToken, runId),
    fetchCatalog(session.accessToken),
  ]);

  if (!runResult.ok) {
    if (runResult.status === 404) {
      notFound();
    }
    return (
      <PortalPageShell
        session={session}
        section="runs"
        title="Run"
        error={runResult.error}
      >
        {null}
      </PortalPageShell>
    );
  }

  const run = runResult.data;
  const [evidenceResult, signoffsResult] = await Promise.all([
    fetchRunEvidence(session.accessToken, runId),
    fetchSignoffs(session.accessToken, { target: `run:${runId}`, limit: 1 }),
  ]);
  const evidence = evidenceResult.ok ? evidenceResult.data : null;
  const signoff = signoffsResult.ok ? (signoffsResult.data[0] ?? null) : null;
  const catalog: CatalogOptions = catalogResult.ok
    ? (catalogResult.data as Catalog)
    : FALLBACK_CATALOG;

  return (
    <PortalPageShell
      session={session}
      section="runs"
      trailing={run.specName ?? "Deleted spec"}
      title={run.specName ?? "Deleted spec"}
      description={
        <>
          <span className="block truncate font-mono text-xs">
            {run.suiteKey ? `${run.suiteKey}/` : ""}
            {run.specPath ?? ""}
          </span>
          <span className="mt-1 block text-xs">
            {run.createdAt ? new Date(run.createdAt).toLocaleString() : "unknown time"}
            {run.triggeredBy ? ` · ${run.triggeredBy}` : ""}
          </span>
        </>
      }
      actions={
        <>
          {run.specId ? (
            <Button asChild variant="outline">
              <Link href={`/dashboard/specs/${encodeURIComponent(run.specId)}`}>
                Back to spec
              </Link>
            </Button>
          ) : null}
          {run.cycleId ? (
            <Button asChild variant="outline">
              <Link href={`/dashboard/cycles/${encodeURIComponent(run.cycleId)}`}>
                Test cycle
              </Link>
            </Button>
          ) : null}
          <Button asChild variant="outline">
            <Link href="/dashboard/runs">All runs</Link>
          </Button>
          <EvidenceTrust
            evidence={evidence}
            signoff={signoff}
            runId={run.id}
            signoffAction={signoffRunAction}
            supersedeAction={supersedeSignoffAction}
            defaultOpen={query.signoff === "1"}
          />
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <RunStatusBadge status={run.status} catalog={catalog} />
        <StageBadge stage={run.stage} />
        <EnvironmentBadge environment={run.environment} />
        <ExpectationBadge
          expectation={run.expectation}
          stage={run.stage}
          status={run.status}
        />
      </div>

      <RunReport run={run} />

      <UiCard variant="filled" className="mt-8">
        <CardBody className="pt-6">
          <div className="flex flex-wrap items-center gap-4">
            <form action={deleteRunAction}>
              <input type="hidden" name="runId" value={run.id} />
              {run.specId ? (
                <input type="hidden" name="specId" value={run.specId} />
              ) : null}
              <SubmitButton variant="outline" pendingLabel="Deleting…">
                Delete run
              </SubmitButton>
            </form>

            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Run id{" "}
              <code className="rounded bg-neutral-200 px-1 py-0.5 dark:bg-neutral-800">
                {run.id}
              </code>
            </p>
          </div>
        </CardBody>
      </UiCard>
    </PortalPageShell>
  );
}
