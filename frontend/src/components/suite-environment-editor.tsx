"use client";

import { useState } from "react";

import type { Suite } from "@/lib/backend";
import type { Environment } from "@/lib/environment";
import { SUITE_FORM_FIELDS } from "@/lib/suite";
import { EnvEditor } from "./env-editor";
import { Field, TextInput } from "./management";
import { Button } from "./ui";

export function SuiteEnvironmentEditor({
  suite,
  environments,
}: {
  suite?: Suite;
  environments: readonly Environment[];
}) {
  const [active, setActive] = useState("");
  const scopes = [
    { key: "", label: "Shared" },
    ...environments.map((environment) => ({
      key: environment.key,
      label: environment.name,
    })),
  ];

  return (
    <div>
      <div
        role="tablist"
        aria-label="Suite environment"
        className="flex flex-wrap gap-1.5"
      >
        {scopes.map((scope) => (
          <Button
            key={scope.key === "" ? "shared" : scope.key}
            type="button"
            role="tab"
            size="sm"
            aria-selected={scope.key === active}
            variant={scope.key === active ? "default" : "outline"}
            onClick={() => setActive(scope.key)}
          >
            {scope.label}
          </Button>
        ))}
      </div>

      <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
        Edit the base URL and env for one environment at a time. Shared values
        apply everywhere; a per-environment value wins for that environment only.
      </p>

      {scopes.map((scope) => {
        const perEnvironment = scope.key !== "";
        const scopeLabel = perEnvironment
          ? ` · ${scope.label}`
          : "";

        return (
          <div
            key={scope.key === "" ? "shared-panel" : scope.key}
            role="tabpanel"
            aria-label={scope.key === "" ? "Shared" : scope.label}
            hidden={scope.key !== active}
            className="mt-4 space-y-4"
          >
            <Field
              label={`Base URL${scopeLabel}`}
              hint="Optional, e.g. https://example.com. A run can still override it."
            >
              <TextInput
                name={
                  perEnvironment
                    ? `${SUITE_FORM_FIELDS.baseUrlByEnvironmentPrefix}${scope.key}`
                    : SUITE_FORM_FIELDS.baseUrl
                }
                defaultValue={
                  perEnvironment
                    ? (suite?.baseUrlByEnvironment?.[scope.key] ?? "")
                    : suite?.baseUrl
                }
                placeholder="https://example.com"
              />
            </Field>

            <EnvEditor
              name={
                perEnvironment
                  ? `${SUITE_FORM_FIELDS.envByEnvironmentPrefix}${scope.key}`
                  : SUITE_FORM_FIELDS.env
              }
              label={`Suite env${scopeLabel}`}
              hint="Used unless a spec env or flow env sets the same key."
              defaultValue={
                perEnvironment
                  ? (suite?.envByEnvironment?.[scope.key] ?? {})
                  : suite?.env
              }
              placeholderKey="KEY"
              placeholderValue="value"
              addLabel="Add variable"
            />
          </div>
        );
      })}
    </div>
  );
}