"use client";

import { useState } from "react";

import type { Environment } from "@/lib/environment";
import { EnvEditor } from "./env-editor";
import { Button } from "./ui";

export function EnvironmentEnvEditor({
  name,
  perEnvironmentName,
  environments,
  label,
  hint,
  defaultValue,
  defaultByEnvironment,
  placeholderKey = "KEY",
  placeholderValue = "value",
  addLabel = "Add variable",
  lockedKeys = [],
}: {
  name: string;
  perEnvironmentName: string;
  environments: readonly Environment[];
  label: string;
  hint?: string;
  defaultValue?: Record<string, string>;
  defaultByEnvironment?: Record<string, Record<string, string>>;
  placeholderKey?: string;
  placeholderValue?: string;
  addLabel?: string;
  lockedKeys?: readonly string[];
}) {
  const [active, setActive] = useState("");
  const scopes = [
    { key: "", label: "Shared", field: name },
    ...environments.map((environment) => ({
      key: environment.key,
      label: environment.name,
      field: `${perEnvironmentName}.${environment.key}`,
    })),
  ];

  return (
    <div>
      <div
        role="tablist"
        aria-label={`${label} environment`}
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
        Shared values apply to every environment. A per-environment value wins
        over the shared value for that environment only.
      </p>

      {scopes.map((scope) => (
        <div
          key={scope.key === "" ? "shared-panel" : scope.key}
          role="tabpanel"
          hidden={scope.key !== active}
          className="mt-3"
        >
          <EnvEditor
            name={scope.field}
            label={scope.key === "" ? label : `${label} · ${scope.label}`}
            hint={hint}
            defaultValue={
              scope.key === ""
                ? defaultValue
                : (defaultByEnvironment?.[scope.key] ?? {})
            }
            placeholderKey={placeholderKey}
            placeholderValue={placeholderValue}
            addLabel={addLabel}
            lockedKeys={lockedKeys}
          />
        </div>
      ))}
    </div>
  );
}