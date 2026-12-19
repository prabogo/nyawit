"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo } from "react";

import type { E2eCatalogOption } from "@/lib/flow-api";
import {
  flowRunChoices,
  type FlowRow,
  type FlowRunRow,
} from "@/lib/flow-tables";
import { type ColumnDef, DataTable } from "./ui";
import { FlowStatusBadge } from "./flow-badges";
import { StageBadge } from "./stage-badges";
import { useIsDesktop } from "@/lib/use-desktop";


export const NEVER_RUN_VALUE = "never-run";

export function FlowsTable({
  rows,
  statusOptions,
}: {
  rows: FlowRow[];
  statusOptions: readonly E2eCatalogOption[];
}) {
  const router = useRouter();

  const columns = useMemo<ColumnDef<FlowRow>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Flow",
        meta: { primary: true, truncate: true },
        cell: ({ row }) => (
          <div className="min-w-0">
            <Link
              href={`/dashboard/flows/${encodeURIComponent(row.original.id)}`}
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
        accessorKey: "stepCount",
        header: "Steps",
        cell: ({ row }) => (
          <span className="tabular-nums">{row.original.stepCountLabel}</span>
        ),
      },
      {
        accessorKey: "description",
        header: "Description",
        cell: ({ row }) =>
          row.original.description ? (
            <span className="text-xs text-neutral-600 dark:text-neutral-400">
              {row.original.description}
            </span>
          ) : (
            <span className="text-xs text-neutral-400 dark:text-neutral-500">—</span>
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
            <FlowStatusBadge status={row.original.status} />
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
      searchPlaceholder="Search flows…"
      initialPageSize={10}
      columnFilters={[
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
          columnId: "stepCount",
          label: "Steps",
          filter: { type: "text", placeholder: "Filter…" },
        },
      ]}
      rowActions={(row) => [
        {
          id: "open",
          label: "Open flow",
          onClick: () => router.push(`/dashboard/flows/${encodeURIComponent(row.id)}`),
        },
        {
          id: "edit",
          label: "Edit flow",
          onClick: () =>
            router.push(`/dashboard/flows/${encodeURIComponent(row.id)}/edit`),
        },
        {
          id: "runs",
          label: "Run history",
          onClick: () =>
            router.push(`/dashboard/flows/runs?flow=${encodeURIComponent(row.id)}`),
        },
      ]}
      onRowClick={(row) => router.push(`/dashboard/flows/${encodeURIComponent(row.id)}`)}
      empty={
        <div className="space-y-2 p-8 text-center">
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            No E2E flow yet.
          </p>
          <Link
            href="/dashboard/flows/new"
            className="text-sm text-primary-600 hover:underline dark:text-primary-400"
          >
            Create the first flow
          </Link>
        </div>
      }
    />
  );
}

export function FlowRunsTable({
  rows,
  statusOptions,
  emptyMessage,
  defaultPageSize = 25,
  compact = false,
  defaultFlowLabel,
}: {
  rows: FlowRunRow[];
  statusOptions: readonly E2eCatalogOption[];
  emptyMessage?: string;
  defaultPageSize?: number;
  compact?: boolean;
  defaultFlowLabel?: string;
}) {
  const router = useRouter();
  const isDesktop = useIsDesktop();

  const columns = useMemo<ColumnDef<FlowRunRow>[]>(
    () => [
      {
        accessorKey: "flowLabel",
        header: "Flow",
        meta: { primary: true, truncate: true },
        cell: ({ row }) => (
          <Link
            href={`/dashboard/flows/runs/${encodeURIComponent(row.original.id)}`}
            className="font-medium text-primary-600 hover:underline dark:text-primary-400"
            onClick={(event) => event.stopPropagation()}
          >
            {row.original.flowLabel}
          </Link>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <FlowStatusBadge status={row.original.status} />,
      },
      {
        accessorKey: "stage",
        header: "Stage",
        cell: ({ row }) => <StageBadge stage={row.original.stage} />,
      },
      {
        accessorKey: "progress",
        header: "Steps",
        cell: ({ row }) => (
          <span className="text-xs text-neutral-600 dark:text-neutral-400">
            {row.original.progress}
          </span>
        ),
      },
      {
        accessorKey: "reason",
        header: "Reason",
        cell: ({ row }) =>
          row.original.reason ? (
            <span className="line-clamp-2 text-xs text-warning-700 dark:text-warning-300">
              {row.original.reason}
            </span>
          ) : (
            <span className="text-xs text-neutral-400 dark:text-neutral-500">—</span>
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
            } satisfies ColumnDef<FlowRunRow>,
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
                columnId: "flowLabel",
                label: "Flow",
                filter: {
                  type: "select" as const,
                  placeholder: "All flows",
                  options: flowRunChoices(rows),
                },
                ...(defaultFlowLabel ? { defaultValue: defaultFlowLabel } : {}),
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
            router.push(`/dashboard/flows/runs/${encodeURIComponent(row.id)}`),
        },
        {
          id: "flow",
          label: "Open flow",
          onClick: () =>
            router.push(`/dashboard/flows/${encodeURIComponent(row.flowId)}`),
        },
      ]}
      onRowClick={(row) =>
        router.push(`/dashboard/flows/runs/${encodeURIComponent(row.id)}`)
      }
      empty={
        emptyMessage ? (
          <p className="p-8 text-center text-sm text-neutral-600 dark:text-neutral-400">
            {emptyMessage}
          </p>
        ) : (
          <div className="space-y-2 p-8 text-center">
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              Nothing has run yet.
            </p>
            <Link
              href="/dashboard/flows"
              className="text-sm text-primary-600 hover:underline dark:text-primary-400"
            >
              Open a flow and press Run
            </Link>
          </div>
        )
      }
    />
  );
}

export function FlowSectionTable({
  statusOptions,
  runRows,
  emptyMessage,
}: {
  statusOptions: readonly E2eCatalogOption[];
  runRows: FlowRunRow[];
  emptyMessage?: string;
}) {
  return (
    <FlowRunsTable
      rows={runRows}
      statusOptions={statusOptions}
      emptyMessage={emptyMessage}
      defaultPageSize={10}
      compact
    />
  );
}
