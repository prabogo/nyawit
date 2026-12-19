import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { fetchSignoff, type SignoffDecision } from "@/lib/backend";
import { requirePortalSession } from "@/server/session";
import { Button, Card as UiCard, CardBody } from "@/components/ui";
import { PortalPageShell } from "@/components/suite-page";

export const metadata: Metadata = {
  title: "Sign-off",
};

export const dynamic = "force-dynamic";

const DECISION_LABELS: Record<SignoffDecision, string> = {
  approved: "Approved",
  rejected: "Rejected",
  needs_work: "Needs work",
};

export default async function SignoffPage({
  params,
}: {
  params: Promise<{ signoffId: string }>;
}) {
  const session = await requirePortalSession();
  const { signoffId } = await params;
  const result = await fetchSignoff(session.accessToken, signoffId);

  if (!result.ok) {
    if (result.status === 404) {
      notFound();
    }
    return (
      <PortalPageShell
        session={session}
        section="signoffs"
        title="Sign-off"
        error={result.error}
      >
        {null}
      </PortalPageShell>
    );
  }

  const signoff = result.data;

  return (
    <PortalPageShell
      session={session}
      section="signoffs"
      trailing={signoff.id}
      title="Sign-off"
      description={
        <span className="text-xs text-neutral-500 dark:text-neutral-400">
          {DECISION_LABELS[signoff.decision]}
          {signoff.reviewerName ? ` · ${signoff.reviewerName}` : ""}
          {signoff.createdAt ? ` · ${new Date(signoff.createdAt).toLocaleString()}` : ""}
        </span>
      }
      actions={
        <Button asChild variant="outline">
          <Link href={`/dashboard/runs/${encodeURIComponent(signoff.targetId)}`}>
            Open run
          </Link>
        </Button>
      }
    >
      <UiCard variant="filled" className="mt-6">
        <CardBody className="space-y-3 pt-6 text-sm">
          <div>
            <span className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Evidence digest
            </span>
            <code className="mt-1 block break-all rounded bg-neutral-100 px-2 py-1 font-mono text-xs dark:bg-neutral-800">
              {signoff.evidenceDigest}
            </code>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span
              className={`rounded-full px-2 py-0.5 font-medium ${
                signoff.verified
                  ? "bg-success-100 text-success-800 dark:bg-success-900/30 dark:text-success-200"
                  : "bg-warning-100 text-warning-800 dark:bg-warning-900/30 dark:text-warning-200"
              }`}
            >
              {signoff.verified ? "Signature verified" : "Signature not verified"}
            </span>
            {signoff.keyId ? (
              <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                key {signoff.keyId}
              </span>
            ) : null}
            {signoff.supersedesId ? (
              <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                replaces {signoff.supersedesId}
              </span>
            ) : null}
          </div>
          {signoff.comment ? (
            <p className="whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">
              {signoff.comment}
            </p>
          ) : null}
          <ul className="space-y-1.5">
            {signoff.policyResult.checks.map((check) => (
              <li key={check.id} className="text-xs text-neutral-600 dark:text-neutral-300">
                <span className="font-medium text-neutral-800 dark:text-neutral-100">
                  {check.ok ? "✓" : "!"} {check.label}
                </span>
                {" — "}
                {check.detail}
              </li>
            ))}
          </ul>
        </CardBody>
      </UiCard>
    </PortalPageShell>
  );
}