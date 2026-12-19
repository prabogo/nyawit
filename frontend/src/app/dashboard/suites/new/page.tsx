import type { Metadata } from "next";

import { fetchEnvironments } from "@/lib/backend";
import { requirePortalSession } from "@/server/session";
import { PortalPageShell, SuiteSection } from "@/components/suite-page";
import { SuiteForm } from "@/components/suites";

import { createSuiteAction } from "../../actions";

export const metadata: Metadata = {
  title: "New suite",
};

export const dynamic = "force-dynamic";

export default async function NewSuitePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;
  const envResult = await fetchEnvironments(session.accessToken);
  const environments = envResult.ok ? envResult.data.environments : undefined;

  return (
    <PortalPageShell
      session={session}
      section="suites"
      trailing="New suite"
      title="New suite"
      description="One suite."
      error={params.error}
    >
      <SuiteSection title="Suite">
        <SuiteForm
          action={createSuiteAction}
          environments={environments}
          redirectTo="/dashboard/suites/new"
          submitLabel="Create suite"
          layout="split"
        />
      </SuiteSection>
    </PortalPageShell>
  );
}
