import {
  routeForSpec,
  selectorsForScenario,
  uiSubject,
} from "./contract-model";
import type { ContractService } from "./contract-service";

export async function selectorContractViolation(
  contracts: Pick<ContractService, "getBySubject"> | undefined,
  specId: string,
  metadata: Record<string, unknown>,
): Promise<string | null> {
  if (!contracts) {
    return null;
  }
  const contract = await contracts.getBySubject(
    uiSubject(specId, routeForSpec(metadata)),
    "ui-mockup",
  );
  if (!contract || !contract.manifest) {
    return null;
  }
  const declared = new Set(contract.manifest.testIds);
  const missing = selectorsForScenario(metadata).filter((selector) => !declared.has(selector));
  if (missing.length === 0) {
    return null;
  }
  return `Selectors missing from the contract testIds: ${missing.join(", ")}`;
}
