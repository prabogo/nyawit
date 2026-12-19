"use client";

import { useState } from "react";

import { Input } from "./ui";
import { Combobox } from "./combobox";
import { Field } from "./management";
import { SubmitButton } from "./submit-button";
import {
  DEFAULT_ENVIRONMENTS,
  type Environment,
} from "@/lib/environment";


export type RecordSuiteOption = {
  id: string;
  name: string;
  key: string;
  baseUrl: string | null;
  baseUrlByEnvironment?: Record<string, string>;
};

function trimmed(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

export function startUrlForSuite(
  suite: RecordSuiteOption | undefined,
  environment?: string | null,
): string {
  const perEnvironment = environment
    ? trimmed(suite?.baseUrlByEnvironment?.[environment])
    : "";
  if (perEnvironment) {
    return perEnvironment;
  }
  const shared = trimmed(suite?.baseUrl);
  if (shared) {
    return shared;
  }
  const fallback = Object.values(suite?.baseUrlByEnvironment ?? {})
    .map((url) => url.trim())
    .find((url) => url !== "");
  return fallback || "https://";
}

export function RecordForm({
  action,
  suites,
  defaultSuiteId,
  environments: environmentList,
  defaultEnvironment,
}: {
  action: (formData: FormData) => Promise<void>;
  suites: readonly RecordSuiteOption[];
  defaultSuiteId: string | null;
  environments?: readonly Environment[];
  defaultEnvironment?: string | null;
}) {
  const environments = environmentList ?? DEFAULT_ENVIRONMENTS;
  const initial =
    suites.find((suite) => suite.id === defaultSuiteId) ?? undefined;
  const [suiteId, setSuiteId] = useState(defaultSuiteId ?? "");
  const [environment, setEnvironment] = useState(defaultEnvironment ?? "");
  const [url, setUrl] = useState(startUrlForSuite(initial, environment));

  function handleSuiteChange(nextId: string) {
    setSuiteId(nextId);
    setUrl(
      startUrlForSuite(
        suites.find((suite) => suite.id === nextId),
        environment,
      ),
    );
  }

  function handleEnvironmentChange(nextEnvironment: string) {
    setEnvironment(nextEnvironment);
    setUrl(
      startUrlForSuite(
        suites.find((suite) => suite.id === suiteId),
        nextEnvironment,
      ),
    );
  }

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="redirectTo" value="/dashboard/specs/record" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Suite" hint="Where the spec will be stored.">
          <Combobox
            name="suiteId"
            options={suites.map((suite) => ({
              value: suite.id,
              label: `${suite.name} (${suite.key})`,
            }))}
            value={suiteId}
            onChange={handleSuiteChange}
            required
            ariaLabel="Suite"
            searchPlaceholder="Search suites…"
          />
        </Field>
        <Field
          label="Environment"
          hint="Shared uses the suite's shared base URL; an environment uses its override."
        >
          <Combobox
            name="environment"
            options={environments.map((entry) => ({
              value: entry.key,
              label: entry.name,
            }))}
            value={environment}
            onChange={handleEnvironmentChange}
            allowEmpty
            emptyLabel="Shared"
            ariaLabel="Environment"
            searchPlaceholder="Search environments…"
          />
        </Field>
      </div>
      <Field
        label="Start URL"
        hint="Prefilled from the suite's shared base URL or the selected environment's override; add a path if needed, e.g. https://app.example.com/login."
      >
        <Input
          name="url"
          required
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="Start URL"
          className="mt-1.5 font-mono text-xs"
        />
      </Field>
      <SubmitButton pendingLabel="Starting recording…">Start recording</SubmitButton>
    </form>
  );
}
