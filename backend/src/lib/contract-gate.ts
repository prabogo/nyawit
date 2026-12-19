import {
  blueprintKindForBuilder,
  isMockupBaseUrl,
  mockupDigestFromBaseUrl,
  operationForSpec,
  operationSubject,
  routeForSpec,
  selectorsForScenario,
  uiSubject,
  type Contract,
  type ContractVerdict,
  type ContractViolation,
} from "./contract-model";
import type { ContractService } from "./contract-service";
import type { PolicyCheck } from "./signoff-model";
import type { Run, Spec } from "./suite-model";

export type ContractGateResult = {
  verdict: ContractVerdict;
  checked: boolean;
  contracts: Contract[];
  violations: ContractViolation[];
  checks: PolicyCheck[];
  reasons: string[];
  rehearsal: boolean;
};

export type ContractGateDeps = {
  contracts: Pick<ContractService, "getBySubject" | "validateRun">;
  mockupPublicUrl: string;
};

function runTime(run: Pick<Run, "createdAt" | "startedAt">): string | null {
  return run.startedAt ?? run.createdAt ?? null;
}

function orderingCheck(contract: Contract, run: Run): PolicyCheck {
  const approvedAt = contract.approvedAt ? new Date(contract.approvedAt).getTime() : NaN;
  const ranAt = runTime(run) ? new Date(runTime(run)!).getTime() : NaN;
  const ok = Number.isFinite(approvedAt) && Number.isFinite(ranAt) && approvedAt <= ranAt;
  return {
    id: "contract_frozen_before_run",
    label: "Contract was approved before the implementation ran",
    ok,
    detail: ok
      ? `Approved ${contract.approvedAt}.`
      : `Contract approved ${contract.approvedAt ?? "never"}; run started ${runTime(run) ?? "unknown"}.`,
  };
}

export async function evaluateContractGate(
  deps: ContractGateDeps,
  spec: Pick<Spec, "id" | "metadata">,
  run: Pick<Run, "baseUrl" | "startedAt" | "createdAt" | "tests" | "id"> & Partial<Run>,
): Promise<ContractGateResult> {
  const kind = blueprintKindForBuilder(spec.metadata.builder);
  const base: ContractGateResult = {
    verdict: "met",
    checked: false,
    contracts: [],
    violations: [],
    checks: [],
    reasons: [],
    rehearsal: false,
  };
  if (!kind) {
    return base;
  }
  const fullRun = run as Run;

  if (kind === "ui-mockup" && (isMockupBaseUrl(run.baseUrl, deps.mockupPublicUrl) || mockupDigestFromBaseUrl(run.baseUrl))) {
    return {
      ...base,
      checked: true,
      verdict: "rehearsal",
      rehearsal: true,
      checks: [
        {
          id: "contract_rehearsal",
          label: "Run is a mockup rehearsal",
          ok: true,
          detail: "Rehearsal proves selectors and navigation, never green.",
        },
      ],
      reasons: ["Rehearsal run against the approved mockup; never green."],
    };
  }

  if (kind === "ui-mockup") {
    const route = routeForSpec(spec.metadata);
    const subject = uiSubject(spec.id, route);
    const contract = await deps.contracts.getBySubject(subject, "ui-mockup");
    if (!contract || contract.status !== "approved") {
      return {
        ...base,
        checked: true,
        verdict: contract?.status === "stale" ? "contract_stale" : "contract_missing",
        checks: [
          {
            id: "contract_approved",
            label: "An approved UI mockup exists for this route",
            ok: false,
            detail: contract
              ? `Contract is ${contract.status}.`
              : `No ui-mockup contract for ${route}.`,
          },
        ],
        reasons: [contract ? `UI contract is ${contract.status}.` : `No approved UI mockup for ${route}.`],
      };
    }
    const checks = [orderingCheck(contract, fullRun)];
    const reasons: string[] = [];
    const approvedDigest = contract.approvedDigest ?? contract.digest;
    const expectedDigest = spec.metadata.contractDigest;
    if (typeof expectedDigest === "string" && expectedDigest !== approvedDigest) {
      checks.push({
        id: "contract_digest_match",
        label: "Spec was authored against the approved digest",
        ok: false,
        detail: `Spec expects ${expectedDigest.slice(0, 16)}…; approved is ${approvedDigest.slice(0, 16)}….`,
      });
      reasons.push("The spec was authored against a different mockup digest.");
    }
    const selectors = selectorsForScenario(spec.metadata);
    const declared = new Set(contract.manifest?.testIds ?? []);
    const missing = selectors.filter((selector) => !declared.has(selector));
    checks.push({
      id: "contract_selectors",
      label: "Every spec selector is in the mockup selector contract",
      ok: missing.length === 0,
      detail: missing.length === 0 ? `${selectors.length} selector(s) checked.` : `Missing test ids: ${missing.join(", ")}.`,
    });
    if (missing.length > 0) {
      reasons.push(`Selectors missing from manifest.testIds: ${missing.join(", ")}`);
    }
    const ok = checks.every((check) => check.ok);
    return {
      ...base,
      checked: true,
      verdict: ok ? "met" : checks.some((check) => check.id === "contract_frozen_before_run" && !check.ok) ? "contract_stale" : "contract_violation",
      contracts: [contract],
      checks,
      reasons,
    };
  }

  const operation = operationForSpec(spec.metadata);
  if (!operation) {
    return {
      ...base,
      checked: true,
      verdict: "contract_missing",
      checks: [
        {
          id: "contract_operation",
          label: "Spec declares an operation subject",
          ok: false,
          detail: "No operation metadata is present on this spec.",
        },
      ],
      reasons: ["The spec does not declare an operation to bind a contract to."],
    };
  }
  const subject = operation.startsWith("op:")
    ? operation
    : operationSubject(...(operation.split(/\s+/, 2) as [string, string]));
  const contract = await deps.contracts.getBySubject(subject, kind);
  if (!contract || contract.status !== "approved") {
    return {
      ...base,
      checked: true,
      verdict: contract?.status === "stale" ? "contract_stale" : "contract_missing",
      checks: [
        {
          id: "contract_approved",
          label: "An approved schema exists for this operation",
          ok: false,
          detail: contract ? `Contract is ${contract.status}.` : `No ${kind} contract for ${subject}.`,
        },
      ],
      reasons: [contract ? `Contract is ${contract.status}.` : `No approved ${kind} contract for ${subject}.`],
    };
  }
  const checks = [orderingCheck(contract, fullRun)];
  if (!checks[0]!.ok) {
    return {
      ...base,
      checked: true,
      verdict: "contract_stale",
      contracts: [contract],
      checks,
      reasons: [checks[0]!.detail],
    };
  }
  if (contract.approvedDigest && contract.approvedDigest !== contract.digest) {
    checks.push({
      id: "contract_digest_match",
      label: "Approved digest matches the frozen artifact",
      ok: false,
      detail: "approved_digest differs from the contract digest.",
    });
    return {
      ...base,
      checked: true,
      verdict: "contract_stale",
      contracts: [contract],
      checks,
      reasons: ["The approved digest does not match the bundle."],
    };
  }
  const validation = await deps.contracts.validateRun(contract, fullRun);
  checks.push({
    id: "contract_validation",
    label: "Zero contract violations over the captured calls",
    ok: validation.verdict === "met",
    detail:
      validation.verdict === "met"
        ? "All captured calls validated."
        : `${validation.violations.length} violation(s).`,
  });
  return {
    ...base,
    checked: true,
    verdict: validation.verdict === "met" ? "met" : validation.verdict,
    contracts: [contract],
    violations: validation.violations,
    checks,
    reasons: validation.violations.map((violation) => violation.message),
  };
}

export function contractPolicyCheck(result: ContractGateResult): PolicyCheck | null {
  if (!result.checked) {
    return null;
  }
  return {
    id: "contract",
    label: "Contract gate passed",
    ok: result.verdict === "met",
    detail:
      result.verdict === "met"
        ? "The spec's contract is approved and satisfied."
        : result.reasons.join(" ") || `Verdict: ${result.verdict}.`,
  };
}
