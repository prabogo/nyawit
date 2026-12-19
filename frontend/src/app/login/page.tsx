import Image from "next/image";
import { redirect } from "next/navigation";
import type { Metadata } from "next";

import { auth } from "@/auth";
import { isLocalAuthMode } from "@/lib/auth-mode";
import { isPortalMember } from "@/lib/groups";
import { Card, CardBody, ThemeToggle } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { Notice } from "@/components/management";

import { signInWithOidc } from "./actions";

export const metadata: Metadata = {
  title: "Sign in",
};

export const dynamic = "force-dynamic";

type LoginPageProps = {
  searchParams: Promise<{ error?: string; reason?: string }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  if (isLocalAuthMode()) {
    redirect("/dashboard");
  }

  const session = await auth();
  const expired = Boolean(session?.error);
  if (session && !expired) {
    redirect(isPortalMember(session.groups) ? "/dashboard" : "/unauthorized");
  }

  const params = await searchParams;
  const notice = params.error
    ? "We couldn't complete sign-in. Please try again."
    : expired || (params.reason && params.reason !== "signed_out")
      ? "Your session expired. Sign in again to continue."
      : params.reason === "signed_out"
        ? "You have been signed out."
        : null;

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-16">
      <div className="fixed right-4 top-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-md">
        <div className="mb-8 flex items-center gap-3">
          <Image
            src="/favicon/favicon.svg"
            alt="NYAWIT icon"
            width={44}
            height={44}
            className="h-11 w-11 shrink-0"
            unoptimized
          />
          <div>
            <h1 className="text-lg font-bold tracking-tight text-neutral-900 dark:text-neutral-50">
              Nyari Witness
            </h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              Sign in to continue
            </p>
          </div>
        </div>

        <Card variant="elevated">
          <CardBody className="space-y-4 pt-6">
            {notice ? <Notice>{notice}</Notice> : null}
            <form action={signInWithOidc}>
              <SubmitButton fullWidth pendingLabel="Signing in…">
                Sign in
              </SubmitButton>
            </form>
          </CardBody>
        </Card>

      </div>
    </main>
  );
}
