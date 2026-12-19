import Link from "next/link";
import type { Metadata } from "next";

import { fetchSignoffs, type Signoff } from "@/lib/backend";
import { signoffRows } from "@/lib/signoff-tables";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { PortalPageShell } from "@/components/suite-page";
import { SignoffsTable } from "@/components/signoff-tables";

export const metadata: Metadata = {
  title: "Sign-offs",
};

export const dynamic = "force-dynamic";

export default async function SignoffsPage() {
  const session = await requirePortalSession();
  const result = await fetchSignoffs(session.accessToken, { limit: 200 });
  const signoffs: Signoff[] = result.ok ? result.data : [];

  return (
    <PortalPageShell
      session={session}
      section="signoffs"
      title="Sign-offs"
      description="QA decisions bound to a run's evidence digest."
      actions={
        <Button asChild variant="outline">
          <Link href="/dashboard/runs">Integration runs</Link>
        </Button>
      }
      error={result.ok ? undefined : result.error}
    >
      <div className="mt-6">
        <SignoffsTable rows={signoffRows(signoffs)} />
      </div>
    </PortalPageShell>
  );
}
