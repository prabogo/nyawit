import {
  runStatusLabel,
  runStatusTone,
  runStatusVariant,
  testStateTone,
  type CatalogOptions,
  FALLBACK_CATALOG,
} from "@/lib/suite";
import { Badge } from "./ui";


export function RunStatusBadge({
  status,
  catalog = FALLBACK_CATALOG,
}: {
  status: string;
  catalog?: CatalogOptions;
}) {
  return (
    <Badge variant={runStatusVariant(runStatusTone(status))}>
      {runStatusLabel(status, catalog)}
    </Badge>
  );
}

export function RunTestStateBadge({ state }: { state: string }) {
  return (
    <Badge variant={runStatusVariant(testStateTone(state))}>
      {state === "pending" ? "pending" : state}
    </Badge>
  );
}
