import {
  flowStatusLabel,
  flowStatusTone,
  flowStatusVariant,
  flowStepStatusLabel,
  flowStepStatusTone,
  FALLBACK_E2E_FLOW_CATALOG,
  type E2eFlowCatalogOptions,
} from "@/lib/flows";
import { Badge } from "./ui";


export function FlowStatusBadge({
  status,
  catalog = FALLBACK_E2E_FLOW_CATALOG,
}: {
  status: string;
  catalog?: E2eFlowCatalogOptions;
}) {
  return (
    <Badge variant={flowStatusVariant(flowStatusTone(status))}>
      {flowStatusLabel(status, catalog)}
    </Badge>
  );
}

export function FlowStepStatusBadge({
  status,
  catalog = FALLBACK_E2E_FLOW_CATALOG,
}: {
  status: string;
  catalog?: E2eFlowCatalogOptions;
}) {
  return (
    <Badge variant={flowStatusVariant(flowStepStatusTone(status))}>
      {flowStepStatusLabel(status, catalog)}
    </Badge>
  );
}
