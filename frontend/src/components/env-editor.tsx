"use client";

import { useMemo, useRef, useState } from "react";

import {
  DYNAMIC_VALUE_TOKENS,
  dynamicValuesIn,
} from "@/lib/dynamic-values";
import { isSensitiveKey, maskEnv } from "@/lib/redaction";
import { Button, Input } from "./ui";


export type EnvRow = {
  id: string;
  key: string;
  value: string;
};

let nextRowId = 0;

function rowId(): string {
  nextRowId += 1;
  return `env-row-${nextRowId}`;
}

export function envRowsFrom(
  env: Record<string, string>,
  lockedKeys: readonly string[] = [],
): EnvRow[] {
  const locked = new Set(lockedKeys);
  const masked = maskEnv(env);
  const rows: EnvRow[] = lockedKeys.map((key) => ({
    id: rowId(),
    key,
    value: masked[key] ?? "",
  }));

  for (const [key, value] of Object.entries(masked)) {
    if (!locked.has(key)) {
      rows.push({ id: rowId(), key, value });
    }
  }

  return rows.length > 0 ? rows : [{ id: rowId(), key: "", value: "" }];
}

export function addEnvRow(rows: readonly EnvRow[]): EnvRow[] {
  return [...rows, { id: rowId(), key: "", value: "" }];
}

export function removeEnvRow(rows: readonly EnvRow[], id: string): EnvRow[] {
  const next = rows.filter((row) => row.id !== id);
  return next.length > 0 ? next : [{ id: rowId(), key: "", value: "" }];
}

export function patchEnvRow(
  rows: readonly EnvRow[],
  id: string,
  patch: Partial<Omit<EnvRow, "id">>,
): EnvRow[] {
  return rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
}

export function serializeEnvRows(rows: readonly { key: string; value: string }[]): string {
  return rows
    .filter((row) => row.key.trim() !== "")
    .map((row) => `${row.key.trim()}=${row.value}`)
    .join("\n");
}

function duplicateKeys(rows: readonly EnvRow[]): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    const key = row.key.trim();
    if (key === "") {
      continue;
    }
    if (seen.has(key)) {
      duplicates.add(key);
    }
    seen.add(key);
  }
  return duplicates;
}

export function EnvEditor({
  name,
  label,
  hint,
  defaultValue,
  placeholderKey = "KEY",
  placeholderValue = "value",
  addLabel = "Add variable",
  lockedKeys = [],
}: {
  name: string;
  label: string;
  hint?: string;
  defaultValue?: Record<string, string>;
  placeholderKey?: string;
  placeholderValue?: string;
  addLabel?: string;
  lockedKeys?: readonly string[];
}) {
  const locked = useMemo(() => new Set(lockedKeys), [lockedKeys]);
  const [rows, setRows] = useState<EnvRow[]>(() =>
    envRowsFrom(defaultValue ?? {}, lockedKeys),
  );
  const [focused, setFocused] = useState<string | null>(null);
  const valueRefs = useRef(new Map<string, HTMLInputElement>());

  const serialized = useMemo(() => serializeEnvRows(rows), [rows]);
  const duplicates = useMemo(() => duplicateKeys(rows), [rows]);

  function update(id: string, patch: Partial<Omit<EnvRow, "id">>) {
    setRows((current) => patchEnvRow(current, id, patch));
  }

  function remove(id: string) {
    setRows((current) => {
      const row = current.find((entry) => entry.id === id);
      if (row && locked.has(row.key.trim())) {
        return current;
      }
      return removeEnvRow(current, id);
    });
  }

  function insertToken(token: string) {
    const target =
      rows.find((row) => row.id === focused) ??
      rows.find((row) => !locked.has(row.key.trim())) ??
      rows[0];
    if (!target) {
      return;
    }

    const input = valueRefs.current.get(target.id);
    const current = target.value;
    const start = input?.selectionStart ?? current.length;
    const end = input?.selectionEnd ?? current.length;
    const next = `${current.slice(0, start)}${token}${current.slice(end)}`;

    update(target.id, { value: next });

    requestAnimationFrame(() => {
      const ref = valueRefs.current.get(target.id);
      if (!ref) {
        return;
      }
      const caret = start + token.length;
      ref.focus();
      ref.setSelectionRange(caret, caret);
    });
  }

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          {label}
        </span>
        <span className="text-xs text-neutral-400 dark:text-neutral-500">
          {rows.filter((row) => row.key.trim() !== "").length} variable
          {rows.filter((row) => row.key.trim() !== "").length === 1 ? "" : "s"}
        </span>
      </div>

      {hint ? (
        <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{hint}</p>
      ) : null}

      <input type="hidden" name={name} value={serialized} />

      <div className="mt-2 space-y-2">
        {rows.map((row, index) => {
          const key = row.key.trim();
          const isDuplicate = key !== "" && duplicates.has(key);
          const isLocked = locked.has(key);
          const dynamic = dynamicValuesIn(row.value);
          const problems = dynamic.filter((hit) => hit.problem !== null);

          return (
            <div key={row.id}>
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-[10rem] flex-1">
                  <Input
                    aria-label={`${label} key ${index + 1}`}
                    placeholder={placeholderKey}
                    value={row.key}
                    readOnly={isLocked}
                    onChange={(event) => update(row.id, { key: event.target.value })}
                    className="font-mono text-xs"
                    size="md"
                    error={isDuplicate ? "Duplicate key — the last value wins." : undefined}
                  />
                </div>

                <div className="min-w-[12rem] flex-[2]">
                  <Input
                    aria-label={`${label} value ${index + 1}`}
                    placeholder={placeholderValue}
                    value={row.value}
                    ref={(element) => {
                      if (element) {
                        valueRefs.current.set(row.id, element);
                      } else {
                        valueRefs.current.delete(row.id);
                      }
                    }}
                    onFocus={() => setFocused(row.id)}
                    onChange={(event) => update(row.id, { value: event.target.value })}
                    className="font-mono text-xs"
                    size="md"
                  />
                  {isSensitiveKey(key) ? (
                    <span className="mt-1 inline-flex items-center rounded-full bg-secondary-100 px-2 py-0.5 text-[11px] font-medium text-secondary-700 dark:bg-secondary-900/30 dark:text-secondary-300">
                      Secret · encrypted at rest
                    </span>
                  ) : null}
                </div>

                {isLocked ? null : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="md"
                    aria-label={`Remove ${key === "" ? `row ${index + 1}` : key}`}
                    title="Remove this variable"
                    onClick={() => remove(row.id)}
                  >
                    ✕
                  </Button>
                )}
              </div>

              {problems.length > 0 ? (
                <p className="mt-1 text-xs text-warning-700 dark:text-warning-300">
                  {problems
                    .map((hit) => `${hit.token} ${hit.problem}`)
                    .join("; ")}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="mt-3 space-y-2">
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRows((current) => addEnvRow(current))}
          >
            {addLabel}
          </Button>
        </div>

        <div className="rounded-lg border border-neutral-200 bg-neutral-50/70 p-3 dark:border-neutral-800 dark:bg-neutral-900/40">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
              Dynamic value
            </span>
            <span className="text-[11px] text-neutral-400 dark:text-neutral-500">
              inserted at the cursor
            </span>
          </div>

          <div
            role="group"
            aria-label="Insert a dynamic value"
            className="mt-2 flex flex-wrap gap-1.5"
          >
            {DYNAMIC_VALUE_TOKENS.map((token) => (
              <Button
                key={token.name}
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Insert {{${token.name}}}`}
                title={`${token.description} e.g. ${token.example}`}
                onClick={() => insertToken(`{{${token.name}}}`)}
                className="h-7 rounded-full border-neutral-200 bg-white px-2.5 font-mono text-[11px] font-normal text-neutral-600 shadow-none hover:border-primary-300 hover:bg-primary-50 hover:text-primary-700 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-300 dark:hover:border-primary-700 dark:hover:bg-primary-900/30 dark:hover:text-primary-200"
              >
                {token.name}
              </Button>
            ))}
          </div>
        </div>
      </div>

      <details className="mt-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-neutral-900/40">
        <summary className="cursor-pointer text-xs text-neutral-500 hover:underline dark:text-neutral-400">
          Token reference
        </summary>
        <dl className="mt-2 grid gap-1 text-xs">
          {DYNAMIC_VALUE_TOKENS.map((token) => (
            <div key={token.name} className="flex flex-wrap items-baseline gap-2">
              <dt className="font-mono text-neutral-700 dark:text-neutral-200">
                {`{{${token.name}}}`}
                {token.length ? (
                  <span className="text-neutral-400 dark:text-neutral-500">
                    {` {{${token.name}:n}}`}
                  </span>
                ) : null}
              </dt>
              <dd className="text-neutral-500 dark:text-neutral-400">
                {token.description}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}
