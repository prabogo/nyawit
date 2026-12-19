"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo } from "react";

import type { CatalogOption } from "@/lib/backend";
import {
  runSpecChoices,
  suiteChoices,
  type RunRow,
  type SpecRow,
  type SuiteRow,
} from "@/lib/suite-tables";
import { useIsDesktop } from "@/lib/use-desktop";
import { Badge, type BadgeVariant, type ColumnDef, DataTable } from "./ui";
import { RunStatusBadge } from "./suite-badges";
import { StageBadge } from "./stage-badges";


export const NEVER_RUN_VALUE = "never-run";

function flakeBadgeVariant(
  tone: "ok" | "warn" | "bad" | "muted",
): BadgeVariant {
  if (tone === "ok") return "success";
  if (tone === "warn") return "warning";
  if (tone === "bad") return "error";
  return "default";
}

export function SuitesTable({
  rows,
  browserOptions,
}: {
  rows: SuiteRow[];
  browserOptions: readonly CatalogOption[];
}) {
  const router = useRouter();

  const columns = useMemo<ColumnDef<SuiteRow>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Suite",
        meta: { primary: true, truncate: true },
        cell: ({ row }) => (
          <div className="min-w-0">
            <Link
              href={`/dashboard/suites/${encodeURIComponent(row.original.id)}`}
              className="font-medium text-primary-600 hover:underline dark:text-primary-400"
              onClick={(event) => event.stopPropagation()}
            >
              {row.original.name}
            </Link>
            <p className="font-mono text-xs text-neutral-500 dark:text-neutral-400">
              {row.original.key}
            </p>
          </div>
        ),
      },
      {
        accessorKey: "hasBaseUrl",
        header: "Base URL",
        cell: ({ row }) =>
          row.original.hasBaseUrl ? (
            <span className="font-mono text-xs text-neutral-600 dark:text-neutral-400">
              {row.original.baseUrlLabel}
            </span>
          ) : (
            <span className="text-xs text-warning-700 dark:text-warning-300">
              Not set
            </span>
          ),
      },
      {
        accessorKey: "specCount",
        header: "Specs",
        cell: ({ row }) => (
          <span className="tabular-nums">{row.original.specCountLabel}</span>
        ),
      },
      {
        accessorKey: "browser",
        header: "Browser",
        cell: ({ row }) =>
          row.original.browser ? (
            <span className="font-mono text-xs">{row.original.browser}</span>
          ) : (
            <span className="text-xs text-neutral-500 dark:text-neutral-400">
              runner default
            </span>
          ),
      },
      {
        accessorKey: "updatedAtLabel",
        header: "Updated",
        cell: ({ row }) => (
          <span className="text-xs text-neutral-500 dark:text-neutral-400">
            {row.original.updatedAtLabel}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <DataTable
      columns={columns}
      data={rows}
      enableSearch
      searchPlaceholder="Search suites…"
      initialPageSize={10}
      columnFilters={[
        {
          columnId: "hasBaseUrl",
          label: "Base URL",
          filter: {
            type: "boolean",
            trueLabel: "Set",
            falseLabel: "Missing",
          },
        },
        {
          columnId: "browser",
          label: "Browser",
          filter: {
            type: "select",
            placeholder: "Any",
            options: browserOptions.map((option) => ({
              value: option.value,
              label: option.label,
            })),
          },
        },
      ]}
      rowActions={(row) => [
        {
          id: "open",
          label: "Open suite",
          onClick: () =>
            router.push(`/dashboard/suites/${encodeURIComponent(row.id)}`),
        },
        {
          id: "edit",
          label: "Edit configuration",
          onClick: () =>
            router.push(
              `/dashboard/suites/${encodeURIComponent(row.id)}/edit`,
            ),
        },
        {
          id: "specs",
          label: "View specs",
          onClick: () =>
            router.push(
              `/dashboard/specs?suite=${encodeURIComponent(row.id)}`,
            ),
        },
      ]}
      onRowClick={(row) =>
        router.push(`/dashboard/suites/${encodeURIComponent(row.id)}`)
      }
      empty={
        <div className="space-y-2 p-8 text-center">
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            No suite yet.
          </p>
          <div className="flex items-center justify-center gap-4">
            <Link
              href="/dashboard/suites/new"
              className="text-sm text-primary-600 hover:underline dark:text-primary-400"
            >
              Create the first suite
            </Link>
          </div>
        </div>
      }
    />
  );
}

export function SpecsTable({
  rows,
  statusOptions,
  emptyMessage,
  defaultPageSize = 25,
  compact = false,
  defaultSuiteKey,
}: {
  rows: SpecRow[];
  statusOptions: readonly CatalogOption[];
  emptyMessage?: string;
  defaultPageSize?: number;
  compact?: boolean;
  defaultSuiteKey?: string;
}) {
  const router = useRouter();

  const columns = useMemo<ColumnDef<SpecRow>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Spec",
        meta: { primary: true, truncate: true },
        cell: ({ row }) => (
          <Link
            href={`/dashboard/specs/${encodeURIComponent(row.original.id)}`}
            className="font-medium text-primary-600 hover:underline dark:text-primary-400"
            onClick={(event) => event.stopPropagation()}
          >
            {row.original.name}
          </Link>
        ),
      },
      {
        accessorKey: "suiteKey",
        header: "Suite",
        cell: ({ row }) => (
          <Link
            href={`/dashboard/suites/${encodeURIComponent(row.original.suiteId)}`}
            className="text-xs hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            {row.original.suiteName}
          </Link>
        ),
      },
      {
        accessorKey: "stage",
        header: "Stage",
        cell: ({ row }) => <StageBadge stage={row.original.stage} />,
      },
      {
        id: "status",
        accessorFn: (row) => row.status || NEVER_RUN_VALUE,
        header: "Last run",
        cell: ({ row }) =>
          row.original.hasRun ? (
            <RunStatusBadge status={row.original.status} />
          ) : (
            <span className="text-xs text-neutral-500 dark:text-neutral-400">
              Never run
            </span>
          ),
      },
      {
        accessorKey: "lastRunAt",
        header: "Last run at",
        cell: ({ row }) => (
          <span className="text-xs text-neutral-500 dark:text-neutral-400">
            {row.original.lastRunAtLabel}
          </span>
        ),
      },
      {
        accessorKey: "flakeScore",
        header: "Flake",
        cell: ({ row }) => (
          <Badge
            variant={flakeBadgeVariant(row.original.flakeTone)}
            className={row.original.flaky ? "" : "opacity-70"}
          >
            {row.original.flakeLabel}
          </Badge>
        ),
      },
      {
        accessorKey: "quarantined",
        header: "Quarantine",
        cell: ({ row }) =>
          row.original.quarantined ? (
            <span title={row.original.quarantineReason || undefined}>
              <Badge variant="warning">Quarantined</Badge>
            </span>
          ) : (
            <span className="text-xs text-neutral-400 dark:text-neutral-500">—</span>
          ),
      },
    ],
    [],
  );

  return (
    <DataTable
      columns={columns}
      data={rows}
      enableSearch
      searchPlaceholder="Search specs…"
      initialPageSize={defaultPageSize}
      columnFilters={[
        ...(compact
          ? []
          : [
              {
                columnId: "suiteKey",
                label: "Suite",
                filter: {
                  type: "select" as const,
                  placeholder: "All suites",
                  options: suiteChoices(rows),
                },
                ...(defaultSuiteKey ? { defaultValue: defaultSuiteKey } : {}),
              },
            ]),
        {
          columnId: "status",
          label: "Last run",
          filter: {
            type: "select",
            placeholder: "Any",
            options: [
              ...statusOptions.map((option) => ({
                value: option.value,
                label: option.label,
              })),
              { value: NEVER_RUN_VALUE, label: "Never run" },
            ],
          },
        },
        {
          columnId: "quarantined",
          label: "Quarantine",
          filter: {
            type: "boolean",
            trueLabel: "Quarantined",
            falseLabel: "Active",
          },
        },
      ]}
      rowActions={(row) => [
        {
          id: "open",
          label: "Open spec",
          onClick: () =>
            router.push(`/dashboard/specs/${encodeURIComponent(row.id)}`),
        },
        {
          id: "edit",
          label: "Edit source",
          onClick: () =>
            router.push(
              `/dashboard/specs/${encodeURIComponent(row.id)}/edit`,
            ),
        },
        {
          id: "runs",
          label: "Run history",
          onClick: () =>
            router.push(`/dashboard/runs?spec=${encodeURIComponent(row.id)}`),
        },
      ]}
      onRowClick={(row) =>
        router.push(`/dashboard/specs/${encodeURIComponent(row.id)}`)
      }
      empty={
        emptyMessage ? (
          <p className="p-8 text-center text-sm text-neutral-600 dark:text-neutral-400">
            {emptyMessage}
          </p>
        ) : (
        <div className="space-y-2 p-8 text-center">
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            No spec matches this view.
          </p>
          <Link
            href="/dashboard/specs/builder"
            className="text-sm text-primary-600 hover:underline dark:text-primary-400"
          >
            Record a scenario
          </Link>
        </div>
        )
      }
    />
  );
}

export function RunsTable({
  rows,
  statusOptions,
  emptyMessage,
  defaultPageSize = 25,
  compact = false,
  defaultSpecLabel,
}: {
  rows: RunRow[];
  statusOptions: readonly CatalogOption[];
  emptyMessage?: string;
  defaultPageSize?: number;
  compact?: boolean;
  defaultSpecLabel?: string;
}) {
  const router = useRouter();
  const isDesktop = useIsDesktop();

  const columns = useMemo<ColumnDef<RunRow>[]>(
    () => [
      {
        accessorKey: "specLabel",
        header: "Spec",
        meta: { primary: true, truncate: true },
        cell: ({ row }) => (
          <Link
            href={`/dashboard/runs/${encodeURIComponent(row.original.id)}`}
            className="font-medium text-primary-600 hover:underline dark:text-primary-400"
            onClick={(event) => event.stopPropagation()}
          >
            {row.original.specLabel}
          </Link>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <RunStatusBadge status={row.original.status} />,
      },
      {
        accessorKey: "stage",
        header: "Stage",
        cell: ({ row }) => <StageBadge stage={row.original.stage} />,
      },
      {
        accessorKey: "counts",
        header: "Tests",
        cell: ({ row }) => (
          <span className="text-xs text-neutral-600 dark:text-neutral-400">
            {row.original.counts}
          </span>
        ),
      },
      {
        accessorKey: "durationMs",
        header: "Duration",
        cell: ({ row }) => (
          <span className="tabular-nums text-xs">{row.original.duration}</span>
        ),
      },
      {
        accessorKey: "startedAt",
        header: "Started",
        cell: ({ row }) => (
          <span className="text-xs text-neutral-500 dark:text-neutral-400">
            {row.original.startedAtLabel}
          </span>
        ),
      },
      ...(isDesktop
        ? []
        : [
            {
              accessorKey: "triggeredBy",
              header: "Run by",
              cell: ({ row }) => (
                <span className="text-xs text-neutral-500 dark:text-neutral-400">
                  {row.original.triggeredBy || "—"}
                </span>
              ),
            } satisfies ColumnDef<RunRow>,
          ]),
    ],
    [isDesktop],
  );

  return (
    <DataTable
      columns={columns}
      data={rows}
      enableSearch
      searchPlaceholder="Search runs…"
      initialPageSize={defaultPageSize}
      columnFilters={[
        {
          columnId: "status",
          label: "Status",
          filter: {
            type: "select",
            placeholder: "Any",
            options: statusOptions.map((option) => ({
              value: option.value,
              label: option.label,
            })),
          },
        },
        ...(compact
          ? []
          : [
              {
                columnId: "specLabel",
                label: "Spec",
                filter: {
                  type: "select" as const,
                  placeholder: "All specs",
                  options: runSpecChoices(rows),
                },
                ...(defaultSpecLabel ? { defaultValue: defaultSpecLabel } : {}),
              },
            ]),
        {
          columnId: "startedAt",
          label: "Started",
          filter: { type: "daterange" },
        },
      ]}
      rowActions={(row) => [
        {
          id: "open",
          label: "Open report",
          onClick: () =>
            router.push(`/dashboard/runs/${encodeURIComponent(row.id)}`),
        },
        ...(row.specId
          ? [
              {
                id: "spec",
                label: "Open spec",
                onClick: () =>
                  router.push(
                    `/dashboard/specs/${encodeURIComponent(row.specId)}`,
                  ),
              },
            ]
          : []),
      ]}
      onRowClick={(row) =>
        router.push(`/dashboard/runs/${encodeURIComponent(row.id)}`)
      }
      empty={
        emptyMessage ? (
          <p className="p-8 text-center text-sm text-neutral-600 dark:text-neutral-400">
            {emptyMessage}
          </p>
        ) : (
        <div className="space-y-2 p-8 text-center">
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Nothing has run with this filter.
          </p>
          <Link
            href="/dashboard/specs"
            className="text-sm text-primary-600 hover:underline dark:text-primary-400"
          >
            Open the spec list to start a run
          </Link>
        </div>
        )
      }
    />
  );
}
