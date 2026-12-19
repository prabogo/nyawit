"use client";

import Link from "next/link";
import { useMemo } from "react";

import type { SignoffDecision } from "@/lib/backend";
import { signoffSuiteChoices, type SignoffRow } from "@/lib/signoff-tables";
import { type ColumnDef, DataTable } from "./ui";

const DECISION_TONE: Record<SignoffDecision, string> = {
  approved:
    "bg-success-100 text-success-800 dark:bg-success-900/30 dark:text-success-200",
  rejected:
    "bg-error-100 text-error-800 dark:bg-error-900/30 dark:text-error-200",
  needs_work:
    "bg-warning-100 text-warning-800 dark:bg-warning-900/30 dark:text-warning-200",
};

export function SignoffsTable({ rows }: { rows: SignoffRow[] }) {
  const columns = useMemo<ColumnDef<SignoffRow>[]>(
    () => [
      {
        accessorKey: "decisionLabel",
        header: "Decision",
        cell: ({ row }) => (
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${DECISION_TONE[row.original.decision]}`}
          >
            {row.original.decisionLabel}
          </span>
        ),
      },
      {
        accessorKey: "suiteLabel",
        header: "Suite",
        cell: ({ row }) =>
          row.original.suiteId ? (
            <Link
              className="text-xs hover:underline"
              href={`/dashboard/suites/${encodeURIComponent(row.original.suiteId)}`}
              onClick={(event) => event.stopPropagation()}
            >
              {row.original.suiteLabel}
            </Link>
          ) : (
            <span className="text-xs text-neutral-500 dark:text-neutral-400">
              {row.original.suiteLabel}
            </span>
          ),
      },
      {
        accessorKey: "specLabel",
        header: "Spec",
        cell: ({ row }) =>
          row.original.specId ? (
            <Link
              className="text-xs font-medium text-primary-600 hover:underline dark:text-primary-400"
              href={`/dashboard/specs/${encodeURIComponent(row.original.specId)}`}
              onClick={(event) => event.stopPropagation()}
            >
              {row.original.specLabel}
            </Link>
          ) : (
            <span className="text-xs text-neutral-500 dark:text-neutral-400">
              {row.original.specLabel}
            </span>
          ),
      },
      {
        accessorKey: "runId",
        header: "Target",
        cell: ({ row }) => (
          <Link
            className="font-mono text-xs text-primary-700 hover:underline dark:text-primary-300"
            href={
              row.original.targetType === "contract"
                ? `/dashboard/review/contracts/${encodeURIComponent(row.original.runId)}`
                : `/dashboard/runs/${encodeURIComponent(row.original.runId)}`
            }
            onClick={(event) => event.stopPropagation()}
          >
            {row.original.runId}
          </Link>
        ),
      },
      {
        accessorKey: "reviewer",
        header: "Reviewer",
        cell: ({ row }) => (
          <span className="text-neutral-700 dark:text-neutral-300">
            {row.original.reviewer}
          </span>
        ),
      },
      {
        accessorKey: "digest",
        header: "Digest",
        cell: ({ row }) => (
          <code className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
            {row.original.digestShort}
          </code>
        ),
      },
      {
        accessorKey: "createdAt",
        header: "When",
        cell: ({ row }) => (
          <span className="text-xs text-neutral-500 dark:text-neutral-400">
            {row.original.createdAtLabel}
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
      searchPlaceholder="Search sign-offs…"
      initialPageSize={25}
      columnFilters={[
        {
          columnId: "suiteLabel",
          label: "Suite",
          filter: {
            type: "select",
            placeholder: "All suites",
            options: signoffSuiteChoices(rows),
          },
        },
      ]}
      empty={
        <p className="p-8 text-center text-sm text-neutral-500 dark:text-neutral-400">
          No sign-offs yet. Open a finished run to record one.
        </p>
      }
    />
  );
}
