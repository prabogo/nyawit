import { redirect } from "next/navigation";
import type { Metadata } from "next";

import { auth } from "@/auth";
import { isLocalAuthMode } from "@/lib/auth-mode";
import { isPortalMember, resolvePortalGroups } from "@/lib/groups";
import { Card, CardBody, CardTitle, ThemeToggle } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";

import { signOutOfIdp } from "../login/actions";

export const metadata: Metadata = {
  title: "Access denied",
};

export const dynamic = "force-dynamic";

export default async function UnauthorizedPage() {
  if (isLocalAuthMode()) {
    redirect("/dashboard");
  }

  const session = await auth();

  if (session?.error) {
    redirect("/logout?reason=session_expired");
  }

  if (!session) {
    redirect("/login");
  }

  if (isPortalMember(session.groups)) {
    redirect("/dashboard");
  }

  const requiredGroups = resolvePortalGroups();

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-16">
      <div className="fixed right-4 top-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-md">
        <Card variant="elevated" className="border-warning-200 dark:border-warning-900/60">
          <CardBody className="space-y-4 pt-6">
            <CardTitle className="text-warning-700 dark:text-warning-400">
              Access denied
            </CardTitle>
            <p className="text-sm text-neutral-600 dark:text-neutral-300">
              Your account is not a member of the Nyari Witness group.
            </p>

            <dl className="space-y-2 text-sm">
              <div className="flex items-start justify-between gap-6">
                <dt className="shrink-0 text-neutral-500 dark:text-neutral-400">
                  Required group
                </dt>
                <dd className="text-right text-neutral-900 dark:text-neutral-100">
                  {requiredGroups.join(", ")}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-6">
                <dt className="shrink-0 text-neutral-500 dark:text-neutral-400">
                  Your groups
                </dt>
                <dd className="min-w-0 break-words text-right text-neutral-900 dark:text-neutral-100">
                  {session.groups?.length ? session.groups.join(", ") : "none"}
                </dd>
              </div>
            </dl>

            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              Ask an administrator to add your account, then sign in again.
            </p>

            <form action={signOutOfIdp}>
              <SubmitButton variant="outline" fullWidth pendingLabel="Signing out…">
                Sign out
              </SubmitButton>
            </form>
          </CardBody>
        </Card>
      </div>
    </main>
  );
}
