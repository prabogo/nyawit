import type { Metadata } from "next";
import Link from "next/link";

import {
  fetchAssets,
  fetchEnvironments,
  fetchRecording,
  fetchSuites,
  type Asset,
} from "@/lib/backend";
import {
  DEFAULT_ENVIRONMENTS,
} from "@/lib/environment";
import { requirePortalSession } from "@/server/session";
import { Button, Card as UiCard, CardBody, CardHeader, CardTitle } from "@/components/ui";
import { PortalPageShell } from "@/components/suite-page";
import { Notice } from "@/components/management";
import { RecordingConsole } from "@/components/recording-console";
import { RecordForm } from "@/components/record-form";

import { startRecordingAction } from "../../actions";

export const metadata: Metadata = {
  title: "Record in browser",
};

export const dynamic = "force-dynamic";

export default async function RecordSpecPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    suite?: string;
    session?: string;
    viewer?: string;
    stopped?: string;
  }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const [suitesResult, assetsResult, environmentsResult] = await Promise.all([
    fetchSuites(session.accessToken),
    fetchAssets(session.accessToken),
    fetchEnvironments(session.accessToken),
  ]);
  const suites = suitesResult.ok ? suitesResult.data : [];
  const assets: Asset[] = assetsResult.ok ? assetsResult.data : [];
  const environments = environmentsResult.ok
    ? environmentsResult.data.environments
    : DEFAULT_ENVIRONMENTS;

  if (params.session) {
    const recording = await fetchRecording(session.accessToken, params.session, 0);
    const initialSteps = recording.ok ? recording.data.steps : [];
    const stopped =
      params.stopped === "1" || (recording.ok && recording.data.done);

    return (
      <PortalPageShell
        session={session}
        section="specs"
        trailing="Recording"
        title="Recorded scenario"
        description="Interact with the browser, then stop and save the spec."
        error={params.error}
        actions={
          <Button asChild variant="outline">
            <Link href="/dashboard/specs/record">New recording</Link>
          </Button>
        }
      >
        <div className="mt-6">
          <RecordingConsole
            sessionId={params.session}
            viewerUrl={params.viewer ?? null}
            initialSteps={initialSteps}
            stopped={stopped}
            assets={assets}
            localMode={session.localMode}
          />
        </div>
      </PortalPageShell>
    );
  }

  const preselected =
    suites.find((suite) => suite.id === params.suite)?.id ??
    (suites.length === 1 ? suites[0].id : null);

  return (
    <PortalPageShell
      session={session}
      section="specs"
      trailing="Record"
      title="Record in browser"
      description="Drive the site in a real browser; each action becomes a scenario step."
      error={params.error}
    >
      {!suitesResult.ok ? (
        <Notice className="mt-6 p-6">{suitesResult.error}</Notice>
      ) : suites.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-dashed border-neutral-300 bg-neutral-50 p-6 text-center text-sm text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900/40 dark:text-neutral-400">
          Create a suite first.{" "}
          <Link
            href="/dashboard/suites/new"
            className="text-primary-600 hover:underline dark:text-primary-400"
          >
            New suite
          </Link>
        </p>
      ) : (
        <UiCard variant="filled" className="mt-6 overflow-visible contain-none isolate">
          <CardHeader>
            <CardTitle className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
              Start a recording
            </CardTitle>
          </CardHeader>
          <CardBody>
            <RecordForm
              action={startRecordingAction}
              suites={suites}
              defaultSuiteId={preselected}
              environments={environments}
            />
          </CardBody>
        </UiCard>
      )}

      {assetsResult.ok && assets.length === 0 ? (
        <p className="mt-6 text-xs text-neutral-500 dark:text-neutral-400">
          Recording a file upload? Upload fixtures first in{" "}
          <Link
            href="/dashboard/assets"
            className="text-primary-600 hover:underline dark:text-primary-400"
          >
            Files
          </Link>
          .
        </p>
      ) : null}
    </PortalPageShell>
  );
}
