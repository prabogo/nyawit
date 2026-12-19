import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { fetchTestCycle } from "@/lib/test-cycle-api";
import {
  nextCycleAction,
  stageForCycleStatus,
  type TestCycleRunSummary,
} from "@/lib/test-cycle";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { PortalPageShell, SuiteSection } from "@/components/suite-page";
import { TestCycleStatusBadge } from "@/components/stage-badges";

import {
  abandonTestCycleAction,
  runTestStageAction,
} from "../../actions";

export const metadata: Metadata = {
  title: "Test cycle",
};

export const dynamic = "force-dynamic";

function RunLink({
  label,
  run,
}: {
  label: string;
  run: TestCycleRunSummary | null;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-neutral-200 py-3 text-sm dark:border-neutral-800">
      <span className="font-medium text-neutral-800 dark:text-neutral-200">
        {label}
      </span>
      {run ? (
        <span className="flex items-center gap-3 text-xs text-neutral-600 dark:text-neutral-400">
          <span>{run.status}</span>
          <span>{run.specVersion == null ? "—" : `v${run.specVersion}`}</span>
          <Link
            className="font-mono text-[11px] text-primary-700 hover:underline dark:text-primary-300"
            href={`/dashboard/runs/${encodeURIComponent(run.id)}`}
          >
            {run.id}
          </Link>
        </span>
      ) : (
        <span className="text-xs text-neutral-500 dark:text-neutral-400">
          Not run
        </span>
      )}
    </div>
  );
}

export default async function TestCyclePage({
  params,
  searchParams,
}: {
  params: Promise<{ cycleId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await requirePortalSession();
  const { cycleId } = await params;
  const query = await searchParams;

  const result = await fetchTestCycle(session.accessToken, cycleId);
  if (!result.ok) {
    if (result.status === 404) {
      notFound();
    }
    return (
      <PortalPageShell
        session={session}
        section="review"
        title="Test cycle"
        error={result.error}
      >
        {null}
      </PortalPageShell>
    );
  }

  const cycle = result.data;
  const specHref = `/dashboard/specs/${encodeURIComponent(cycle.specId)}`;
  const nextStage = stageForCycleStatus(cycle.status);
  const active = !["complete", "abandoned"].includes(cycle.status);

  return (
    <PortalPageShell
      session={session}
      section="review"
      trailing={cycle.specName ?? "Test cycle"}
      title={cycle.specName ?? "Test cycle"}
      description={
        <span className="font-mono text-xs">
          <Link href={specHref} className="hover:underline">
            {cycle.suiteKey ?? "suite"}
          </Link>
          /{cycle.specPath ?? cycle.specId}
        </span>
      }
      actions={
        <>
          <Button asChild variant="outline">
            <Link href={specHref}>Spec</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard/review">Review queue</Link>
          </Button>
          {cycle.status === "complete" && cycle.signoffRunId ? (
            <Button asChild>
              <Link
                href={`/dashboard/runs/${encodeURIComponent(cycle.signoffRunId)}?signoff=1`}
              >
                Sign-off
              </Link>
            </Button>
          ) : cycle.greenRunId ? (
            <Button asChild variant="outline">
              <Link
                href={`/dashboard/runs/${encodeURIComponent(cycle.greenRunId)}`}
              >
                Green run
              </Link>
            </Button>
          ) : null}
        </>
      }
      error={query.error}
    >
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <TestCycleStatusBadge status={cycle.status} />
        <span className="font-mono text-xs text-neutral-500 dark:text-neutral-400">
          {cycle.id}
        </span>
        <span className="text-xs text-neutral-500 dark:text-neutral-400">
          {cycle.specVersion == null ? "No version" : `Spec version ${cycle.specVersion}`}
        </span>
      </div>

      <p className="mt-4 text-sm text-neutral-600 dark:text-neutral-400">
        {nextCycleAction(cycle)}
      </p>

      <SuiteSection title="Stages">
        <RunLink label="Red — the test should fail first" run={cycle.redRun} />
        <RunLink label="Green — the test should pass" run={cycle.greenRun} />
        <RunLink label="Refactor — the test still passes" run={cycle.refactorRun} />
      </SuiteSection>

      <SuiteSection
        title="Definition of done"
        description={cycle.definitionOfDone.passed ? "All checks pass." : "Some checks are still open."}
      >
        <ul className="space-y-2 text-sm">
          {cycle.definitionOfDone.checks.map((check) => (
            <li key={check.id} className="flex items-start gap-2">
              <span
                className={
                  check.ok
                    ? "text-success-700 dark:text-success-300"
                    : "text-warning-700 dark:text-warning-300"
                }
              >
                {check.ok ? "✓" : "•"}
              </span>
              <span>
                <span className="font-medium text-neutral-800 dark:text-neutral-200">
                  {check.label}
                </span>
                <span className="ml-2 text-xs text-neutral-500 dark:text-neutral-400">
                  {check.detail}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </SuiteSection>

      {active ? (
        <SuiteSection
          title="Actions"
          description={
            nextStage
              ? `The next stage is ${nextStage}.`
              : "This cycle is no longer active."
          }
        >
          <div className="flex flex-wrap gap-3">
            {nextStage ? (
              <form action={runTestStageAction}>
                <input type="hidden" name="cycleId" value={cycle.id} />
                <input type="hidden" name="stage" value={nextStage} />
                <SubmitButton pendingLabel="Running…">
                  Run {nextStage}
                </SubmitButton>
              </form>
            ) : null}
            <form action={abandonTestCycleAction}>
              <input type="hidden" name="cycleId" value={cycle.id} />
              <SubmitButton variant="outline" pendingLabel="Stopping…">
                Abandon cycle
              </SubmitButton>
            </form>
          </div>
        </SuiteSection>
      ) : null}
    </PortalPageShell>
  );
}
