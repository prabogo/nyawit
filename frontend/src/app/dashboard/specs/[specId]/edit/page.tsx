import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { fetchEnvironments, fetchSuite, fetchSpec } from "@/lib/backend";
import { requirePortalSession } from "@/server/session";
import { Button, Card as UiCard, CardBody, CardHeader, CardTitle } from "@/components/ui";
import { PortalPageShell, SuiteSection } from "@/components/suite-page";
import { SpecForm } from "@/components/suites";
import { EnvTable } from "@/components/env-display";

import { saveSpecAction } from "../../../actions";

export const metadata: Metadata = {
  title: "Edit spec",
};

export const dynamic = "force-dynamic";

export default async function EditSpecPage({
  params,
  searchParams,
}: {
  params: Promise<{ specId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await requirePortalSession();
  const { specId } = await params;
  const query = await searchParams;

  const specResult = await fetchSpec(session.accessToken, specId);
  if (!specResult.ok) {
    if (specResult.status === 404) {
      notFound();
    }
    return (
      <PortalPageShell
        session={session}
        section="specs"
        title="Edit spec"
        error={specResult.error}
      >
        {null}
      </PortalPageShell>
    );
  }

  const spec = specResult.data;
  const [suiteResult, envResult] = await Promise.all([
    fetchSuite(session.accessToken, spec.suiteId),
    fetchEnvironments(session.accessToken),
  ]);
  const environments = envResult.ok ? envResult.data.environments : undefined;

  const suites = suiteResult.ok
    ? [
        {
          id: suiteResult.data.suite.id,
          key: suiteResult.data.suite.key,
          name: suiteResult.data.suite.name,
          baseUrl: suiteResult.data.suite.baseUrl,
        },
      ]
    : [{ id: spec.suiteId, key: spec.suiteKey, name: spec.suiteKey, baseUrl: null }];

  const specHref = `/dashboard/specs/${encodeURIComponent(spec.id)}`;

  return (
    <PortalPageShell
      session={session}
      section="specs"
      trailing="Edit"
      title={`Edit ${spec.name}`}
      description={
        <span className="font-mono text-xs">
          {spec.suiteKey}/{spec.path}
        </span>
      }
      actions={
        <Button asChild variant="outline">
          <Link href={specHref}>Back to spec</Link>
        </Button>
      }
      error={query.error}
    >
      <div className="mt-6">
        <SpecForm
          action={saveSpecAction}
          suites={suites}
          spec={spec}
          environments={environments}
          redirectTo={specHref}
          submitLabel="Save spec"
        />
      </div>

      {spec.versions.length > 0 ? (
        <UiCard variant="filled" className="mt-8">
          <CardHeader>
            <CardTitle className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
              Version history ({spec.versions.length})
            </CardTitle>
          </CardHeader>
          <CardBody>
            <ul className="space-y-1 text-xs text-neutral-500 dark:text-neutral-400">
              {spec.versions.map((version) => (
                <li key={version.id}>
                  v{version.version} · {version.sizeBytes} bytes ·{" "}
                  {version.createdAt
                    ? new Date(version.createdAt).toLocaleString()
                    : "unknown"}
                  {version.createdBy ? ` · ${version.createdBy}` : ""}
                </li>
              ))}
            </ul>
          </CardBody>
        </UiCard>
      ) : null}

      {Object.keys(spec.env).length > 0 ? (
        <SuiteSection
          title={`Current spec env (${Object.keys(spec.env).length} keys)`}
        >
          <EnvTable env={spec.env} />
        </SuiteSection>
      ) : null}
    </PortalPageShell>
  );
}
