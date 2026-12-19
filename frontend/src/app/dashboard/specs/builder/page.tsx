import Link from "next/link";
import type { Metadata } from "next";

import { fetchAssets, fetchSpec, fetchSuites } from "@/lib/backend";
import {
  MAX_SCENARIO_DELAY_SECONDS,
  type ScenarioRow,
} from "@/lib/spec-blueprint";
import { requirePortalSession } from "@/server/session";
import { PortalPageShell } from "@/components/suite-page";
import { Notice } from "@/components/management";
import { BlueprintForm } from "@/components/spec-builder";

import {
  createSpecFromBlueprintAction,
  updateScenarioAction,
} from "../../actions";

function scenarioRowsFrom(metadata: Record<string, unknown>): ScenarioRow[] {
  const value = metadata.scenario;
  if (!Array.isArray(value)) return [];

  const rows: ScenarioRow[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object") continue;
    const step = entry as Record<string, unknown>;
    if (typeof step.action !== "string") continue;
    rows.push({
      action: step.action,
      strategy: typeof step.strategy === "string" ? step.strategy : "testid",
      target: typeof step.target === "string" ? step.target : "",
      value: typeof step.value === "string" ? step.value : "",
      present: step.present !== false,
      ...(typeof step.assetId === "string" ? { assetId: step.assetId } : {}),
      ...(typeof step.endStrategy === "string" ? { endStrategy: step.endStrategy } : {}),
      ...(typeof step.endTarget === "string" ? { endTarget: step.endTarget } : {}),
      ...(typeof step.delaySeconds === "number" && step.delaySeconds > 0
        ? {
            delaySeconds: Math.min(
              MAX_SCENARIO_DELAY_SECONDS,
              Math.max(0, Math.round(step.delaySeconds)),
            ),
          }
        : {}),
    });
  }
  return rows;
}

export const metadata: Metadata = {
  title: "Scenario recorder",
};

export const dynamic = "force-dynamic";

export default async function SpecBuilderPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; suite?: string; spec?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const [suitesResult, assetsResult, specResult] = await Promise.all([
    fetchSuites(session.accessToken),
    fetchAssets(session.accessToken),
    params.spec
      ? fetchSpec(session.accessToken, params.spec)
      : Promise.resolve(null),
  ]);
  const suites = suitesResult.ok ? suitesResult.data : [];
  const assets = assetsResult.ok
    ? assetsResult.data.map((asset) => ({
        id: asset.id,
        name: asset.name,
        fileName: asset.fileName,
      }))
    : [];
  const editing = specResult?.ok ? specResult.data : null;
  const defaultSuiteId =
    editing?.suiteId ??
    suites.find((suite) => suite.id === params.suite)?.id ??
    (suites.length === 1 ? suites[0].id : null);
  const initialScenario = editing ? scenarioRowsFrom(editing.metadata) : undefined;

  return (
    <PortalPageShell
      session={session}
      section="specs"
      trailing={editing ? "Edit scenario" : "Recorder"}
      title={editing ? `Edit ${editing.name}` : "Scenario recorder"}
      description={
        editing
          ? "Change the stored steps; saving regenerates the Playwright source."
          : "Record a Playwright scenario from ordered steps."
      }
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
        <div className="mt-6">
          <BlueprintForm
            action={editing ? updateScenarioAction : createSpecFromBlueprintAction}
            assets={assets}
            suites={suites.map((suite) => ({
              id: suite.id,
              key: suite.key,
              name: suite.name,
              baseUrl: suite.baseUrl,
            }))}
            defaultSuiteId={defaultSuiteId}
            redirectTo={
              editing
                ? `/dashboard/specs/builder?spec=${encodeURIComponent(editing.id)}`
                : defaultSuiteId
                  ? `/dashboard/specs/builder?suite=${encodeURIComponent(defaultSuiteId)}`
                  : "/dashboard/specs/builder"
            }
            submitLabel={editing ? "Save scenario" : "Create spec"}
            specId={editing?.id}
            initialName={editing?.name}
            initialScenario={initialScenario}
            initialEnv={editing?.env}
          />
        </div>
      )}
    </PortalPageShell>
  );
}
