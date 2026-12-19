"use client";

import type { CatalogOption } from "@/lib/backend";
import type { RunRow, SpecRow } from "@/lib/suite-tables";
import { RunsTable, SpecsTable } from "./suite-tables";

export function SuiteSectionTable(
  props:
    | {
        kind: "specs";
        specRows: SpecRow[];
        statusOptions: readonly CatalogOption[];
        emptyMessage?: string;
      }
    | {
        kind: "runs";
        runRows: RunRow[];
        statusOptions: readonly CatalogOption[];
        emptyMessage?: string;
      },
) {
  if (props.kind === "specs") {
    return (
      <SpecsTable
        rows={props.specRows}
        statusOptions={props.statusOptions}
        emptyMessage={props.emptyMessage}
        defaultPageSize={10}
        compact
      />
    );
  }

  return (
    <RunsTable
      rows={props.runRows}
      statusOptions={props.statusOptions}
      emptyMessage={props.emptyMessage}
      defaultPageSize={10}
      compact
    />
  );
}
