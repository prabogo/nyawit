import type { Metadata } from "next";

import { fetchEnvironments } from "@/lib/backend";
import { requirePortalSession } from "@/server/session";
import {
  Card as UiCard,
  CardBody,
  CardHeader,
  CardTitle,
  Input,
} from "@/components/ui";
import { Field } from "@/components/management";
import { SubmitButton, SubmitTextButton } from "@/components/submit-button";
import { PortalPageShell } from "@/components/suite-page";

import {
  createEnvironmentAction,
  deleteEnvironmentAction,
  setDefaultEnvironmentAction,
} from "../actions";

export const metadata: Metadata = {
  title: "Environments",
};

export const dynamic = "force-dynamic";

export default async function EnvironmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const envResult = await fetchEnvironments(session.accessToken);
  const environments = envResult.ok ? envResult.data.environments : [];

  return (
    <PortalPageShell
      session={session}
      section="environments"
      title="Environments"
      description="Named targets for suite, spec and flow env values."
      error={params.error ?? (envResult.ok ? undefined : envResult.error)}
    >
      <UiCard variant="filled" className="mt-6">
        <CardHeader>
          <CardTitle className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
            Add an environment
          </CardTitle>
        </CardHeader>
        <CardBody>
          <form action={createEnvironmentAction}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Key" hint="Stable slug, e.g. preprod.">
                <Input
                  name="key"
                  placeholder="Key"
                  className="mt-1.5"
                  required
                />
              </Field>
              <Field label="Name" hint="Shown in the portal, e.g. Preprod.">
                <Input
                  name="name"
                  placeholder="Name"
                  className="mt-1.5"
                  required
                />
              </Field>
              <Field label="Description" hint="Optional, e.g. Pre-production.">
                <Input
                  name="description"
                  placeholder="Description"
                  className="mt-1.5"
                />
              </Field>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4 dark:border-neutral-800">
              <label className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300">
                <input
                  type="checkbox"
                  name="isDefault"
                  className="h-4 w-4 rounded border-neutral-300 accent-primary-600 dark:border-neutral-700"
                />
                Make default
              </label>
              <SubmitButton pendingLabel="Adding…">Add environment</SubmitButton>
            </div>
          </form>
        </CardBody>
      </UiCard>

      <UiCard variant="filled" className="mt-8">
        <CardHeader>
          <CardTitle className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
            Environments ({environments.length})
          </CardTitle>
        </CardHeader>
        <CardBody>
          {environments.length === 0 ? (
            <p className="rounded-xl border border-dashed border-neutral-300 bg-neutral-50 p-6 text-center text-sm text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900/40 dark:text-neutral-400">
              No environments yet. Add one above.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  <tr>
                    <th className="py-2 pr-4">Name</th>
                    <th className="py-2 pr-4">Key</th>
                    <th className="py-2 pr-4">Description</th>
                    <th className="py-2 pr-4">Default</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {environments.map((environment) => (
                    <tr key={environment.id}>
                      <td className="py-2 pr-4 font-medium text-neutral-900 dark:text-neutral-100">
                        {environment.name}
                      </td>
                      <td className="py-2 pr-4 font-mono text-xs text-neutral-500 dark:text-neutral-400">
                        {environment.key}
                      </td>
                      <td className="py-2 pr-4 text-xs text-neutral-500 dark:text-neutral-400">
                        {environment.description ?? "—"}
                      </td>
                      <td className="py-2 pr-4 text-xs text-neutral-500 dark:text-neutral-400">
                        {environment.isDefault ? "Yes" : "No"}
                      </td>
                      <td className="py-2">
                        <div className="flex items-center gap-2">
                          {environment.isDefault ? null : (
                            <form action={setDefaultEnvironmentAction}>
                              <input
                                type="hidden"
                                name="environmentId"
                                value={environment.id}
                              />
                              <SubmitTextButton
                                pendingLabel="Saving…"
                                className="text-xs text-primary-600 hover:underline disabled:opacity-60 dark:text-primary-400"
                              >
                                Make default
                              </SubmitTextButton>
                            </form>
                          )}
                          {environment.isDefault ? null : (
                            <form action={deleteEnvironmentAction}>
                              <input
                                type="hidden"
                                name="environmentId"
                                value={environment.id}
                              />
                              <SubmitTextButton
                                pendingLabel="Deleting…"
                                className="text-xs text-error-600 hover:underline disabled:opacity-60 dark:text-error-400"
                              >
                                Delete
                              </SubmitTextButton>
                            </form>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </UiCard>
    </PortalPageShell>
  );
}