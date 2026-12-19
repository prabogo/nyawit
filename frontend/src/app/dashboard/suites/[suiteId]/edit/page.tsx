import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { fetchEnvironments, fetchSuite } from "@/lib/backend";
import { missingEnvKeys } from "@/lib/suite";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { PortalPageShell, SuiteSection } from "@/components/suite-page";
import { Notice } from "@/components/management";
import { SuiteForm } from "@/components/suites";
import { EnvTable } from "@/components/env-display";

import {
  deleteSuiteAction,
  updateSuiteAction,
} from "../../../actions";

export const metadata: Metadata = {
  title: "Edit suite",
};

export const dynamic = "force-dynamic";

export default async function EditSuitePage({
  params,
  searchParams,
}: {
  params: Promise<{ suiteId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await requirePortalSession();
  const { suiteId } = await params;
  const query = await searchParams;

  const suiteResult = await fetchSuite(session.accessToken, suiteId);
  if (!suiteResult.ok) {
    if (suiteResult.status === 404) {
      notFound();
    }
    return (
      <PortalPageShell
        session={session}
        section="suites"
        title="Edit suite"
        error={suiteResult.error}
      >
        {null}
      </PortalPageShell>
    );
  }

  const { suite, specs } = suiteResult.data;
  const envResult = await fetchEnvironments(session.accessToken);
  const environments = envResult.ok ? envResult.data.environments : undefined;
  const blankKeys = missingEnvKeys(suite);
  const suiteHref = `/dashboard/suites/${encodeURIComponent(suite.id)}`;

  return (
    <PortalPageShell
      session={session}
      section="suites"
      trailing="Edit"
      title={`Edit ${suite.name}`}
      description="Change the suite's identity, base URL, browser or suite env."
      actions={
        <Button asChild variant="outline">
          <Link href={suiteHref}>Back to suite</Link>
        </Button>
      }
      error={query.error}
    >
      {blankKeys.length > 0 ? (
        <Notice className="mt-4 text-xs">
          Still blank: <code>{blankKeys.join(", ")}</code>.
        </Notice>
      ) : null}

      <SuiteSection title="Suite">
        <SuiteForm
          action={updateSuiteAction}
          suite={suite}
          environments={environments}
          redirectTo={suiteHref}
          submitLabel="Save suite"
          layout="split"
        />
      </SuiteSection>

      {Object.keys(suite.env).length > 0 ? (
        <SuiteSection
          title={`Current suite env (${Object.keys(suite.env).length} keys)`}
        >
          <EnvTable env={suite.env} />
        </SuiteSection>
      ) : null}

      <SuiteSection
        title="Delete suite"
        description={
          <>
            Removes its {specs.length} spec{specs.length === 1 ? "" : "s"}. Past
            runs stay readable.
          </>
        }
        tone="danger"
      >
        <form action={deleteSuiteAction}>
          <input type="hidden" name="suiteId" value={suite.id} />
          <SubmitButton variant="outline" pendingLabel="Deleting…">
            Delete suite
          </SubmitButton>
        </form>
      </SuiteSection>
    </PortalPageShell>
  );
}
