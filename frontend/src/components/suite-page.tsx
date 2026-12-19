import type { ReactNode } from "react";

import { breadcrumbFor, type PortalSection } from "@/lib/nav";
import type { PortalSession } from "@/server/session";
import { Card as UiCard, CardBody, PageHeader } from "./ui";
import { AppShell } from "./app-shell";
import { ErrorBanner } from "./management";
import { signOutOfIdp } from "@/app/login/actions";

export function PortalPageShell({
  session,
  section,
  trailing,
  title,
  description,
  actions,
  error,
  children,
}: {
  session: PortalSession;
  section: PortalSection;
  trailing?: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  return (
    <AppShell
      breadcrumb={breadcrumbFor(section, trailing)}
      active={section}
      user={{ name: session.localMode ? "" : session.username }}
      {...(session.localMode ? {} : { signOutAction: signOutOfIdp })}
    >
      <PageHeader title={title} description={description}>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </PageHeader>

      <ErrorBanner message={error} />

      {children}
    </AppShell>
  );
}

export const ManagementPageShell = PortalPageShell;

export function SuiteSection({
  title,
  description,
  action,
  tone = "default",
  children,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  tone?: "default" | "danger";
  children: ReactNode;
}) {
  return (
    <UiCard
      variant="filled"
      className={
        tone === "danger"
          ? "mt-8 border-error-200 dark:border-error-900/60"
          : "mt-8"
      }
    >
      <CardBody className="pt-6">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              className={
                tone === "danger"
                  ? "text-sm font-semibold text-error-700 dark:text-error-300"
                  : "text-sm font-semibold text-neutral-800 dark:text-neutral-200"
              }
            >
              {title}
            </h2>
            {description ? (
              <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
                {description}
              </p>
            ) : null}
          </div>
          {action}
        </div>
        {children}
      </CardBody>
    </UiCard>
  );
}

export const ManagementSection = SuiteSection;
