import Link from "next/link";
import type { Metadata } from "next";

import { fetchTestCycles } from "@/lib/test-cycle-api";
import { fetchContracts } from "@/lib/contracts-api";
import {
  contractQueueGroups,
  contractStatusTone,
  CONTRACT_KIND_LABELS,
  CONTRACT_STATUS_LABELS,
} from "@/lib/contracts";
import { Badge } from "@/components/ui";
import {
  groupCyclesForReview,
  nextCycleAction,
  type TestCycle,
} from "@/lib/test-cycle";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { PortalPageShell, SuiteSection } from "@/components/suite-page";
import { TestCycleStatusBadge } from "@/components/stage-badges";

export const metadata: Metadata = {
  title: "Review",
};

export const dynamic = "force-dynamic";

function CycleRow({ cycle }: { cycle: TestCycle }) {
  const specHref = `/dashboard/specs/${encodeURIComponent(cycle.specId)}`;
  const cycleHref = `/dashboard/cycles/${encodeURIComponent(cycle.id)}`;

  return (
    <tr className="border-t border-neutral-200 dark:border-neutral-800">
      <td className="px-2 py-3">
        <Link
          href={specHref}
          className="text-sm font-medium text-neutral-900 hover:underline dark:text-neutral-100"
        >
          {cycle.specName ?? cycle.specPath ?? cycle.specId}
        </Link>
        <div className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
          {cycle.suiteKey ? `${cycle.suiteKey}/` : ""}
          {cycle.specPath ?? ""}
        </div>
      </td>
      <td className="px-2 py-3">
        <TestCycleStatusBadge status={cycle.status} />
      </td>
      <td className="px-2 py-3 text-xs text-neutral-600 dark:text-neutral-400">
        {cycle.specVersion == null ? "—" : `v${cycle.specVersion}`}
      </td>
      <td className="px-2 py-3 text-xs text-neutral-600 dark:text-neutral-400">
        {nextCycleAction(cycle)}
      </td>
      <td className="px-2 py-3">
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={cycleHref}>Open cycle</Link>
          </Button>
          {cycle.status === "complete" && cycle.signoffRunId ? (
            <Button asChild variant="outline" size="sm">
              <Link
                href={`/dashboard/runs/${encodeURIComponent(cycle.signoffRunId)}?signoff=1`}
              >
                Sign-off
              </Link>
            </Button>
          ) : null}
        </div>
      </td>
    </tr>
  );
}

export default async function ReviewPage() {
  const session = await requirePortalSession();
  const [result, contractsResult] = await Promise.all([
    fetchTestCycles(session.accessToken, { limit: 200 }),
    fetchContracts(session.accessToken, { limit: 200 }),
  ]);
  const cycles = result.ok ? result.data : [];
  const contracts = contractsResult.ok ? contractsResult.data : [];
  const awaitingContracts = contractQueueGroups(contracts).awaitingReview;
  const awaitingCycles = groupCyclesForReview(cycles).flatMap(
    (group) => group.cycles,
  );

  return (
    <PortalPageShell
      session={session}
      section="review"
      title="Review"
      description="Contracts and test cycles waiting for a human decision."
      actions={
        <Button asChild variant="outline">
          <Link href="/dashboard/specs">Specs</Link>
        </Button>
      }
      error={result.ok ? undefined : result.error}
    >
      <SuiteSection
        title={`Contracts (${awaitingContracts.length} awaiting review)`}
        description="Expectations frozen before implementation appear here for approval."
      >
        {awaitingContracts.length === 0 ? (
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            No contracts are awaiting review. Create one from your agent
            workflow, then request review to see it here.
          </p>
        ) : (
          <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  <tr>
                    <th className="px-2 py-2">Contract</th>
                    <th className="px-2 py-2">Kind</th>
                    <th className="px-2 py-2">Status</th>
                    <th className="px-2 py-2">Digest</th>
                    <th className="px-2 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {awaitingContracts.map((contract) => (
                    <tr
                      key={contract.id}
                      className="border-t border-neutral-200 dark:border-neutral-800"
                    >
                      <td className="px-2 py-3">
                        <Link
                          href={`/dashboard/review/contracts/${encodeURIComponent(contract.id)}`}
                          className="font-mono text-xs font-medium text-primary-700 hover:underline dark:text-primary-300"
                        >
                          {contract.kind === "ui-mockup" && contract.manifest?.name
                            ? contract.manifest.name
                            : contract.subject}
                        </Link>
                        {contract.kind === "ui-mockup" ? (
                          <div className="mt-1 font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                            {contract.subject}
                            {contract.usages.length > 0
                              ? ` · ${contract.usages.length} spec(s)`
                              : ""}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-2 py-3 text-xs">
                        {CONTRACT_KIND_LABELS[contract.kind]}
                      </td>
                      <td className="px-2 py-3">
                        <Badge variant={contractStatusTone(contract.status)}>
                          {CONTRACT_STATUS_LABELS[contract.status]}
                        </Badge>
                      </td>
                      <td className="px-2 py-3 font-mono text-xs text-neutral-500 dark:text-neutral-400">
                        {contract.digest.slice(0, 12)}…
                      </td>
                      <td className="px-2 py-3">
                        <Button asChild variant="outline" size="sm">
                          <Link
                            href={`/dashboard/review/contracts/${encodeURIComponent(contract.id)}`}
                          >
                            Open
                          </Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </SuiteSection>

      <SuiteSection
        title={`Test cycles (${awaitingCycles.length} awaiting review)`}
        description="Test cycles waiting for a run, a fix or a human decision appear here for review."
      >
        {awaitingCycles.length === 0 ? (
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            No test cycles are awaiting review. Start a test cycle from a spec
            page to see it here.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                <tr>
                  <th className="px-2 py-2">Spec</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Version</th>
                  <th className="px-2 py-2">Next</th>
                  <th className="px-2 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {awaitingCycles.map((cycle) => (
                  <CycleRow key={cycle.id} cycle={cycle} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SuiteSection>
    </PortalPageShell>
  );
}
