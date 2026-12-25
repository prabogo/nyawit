import { mapResult, queryString, requestJson, type ApiResult } from "./api-client";

export type ContractKind = "ui-mockup" | "api-schema" | "graphql-schema";
export type ContractStatus = "draft" | "in_review" | "approved" | "rejected" | "stale";
export type ContractProvenance = "authored" | "derived" | "imported";
export type ContractVerdict =
  | "met"
  | "contract_missing"
  | "contract_stale"
  | "contract_violation"
  | "drifted"
  | "rehearsal";

export type ContractManifest = {
  name: string;
  routes: { path: string; label?: string }[];
  viewports: string[];
  states: string[];
  testIds: string[];
};

export type ContractSignoff = {
  id: string;
  decision: "approved" | "rejected" | "needs_work";
  comment: string | null;
  reviewerSub: string | null;
  reviewerName: string | null;
  createdAt: string;
};

export type ContractUsage = {
  specId: string;
  route: string;
};

export type Contract = {
  id: string;
  kind: ContractKind;
  subject: string;
  digest: string;
  artifact: Record<string, unknown>;
  status: ContractStatus;
  provenance: ContractProvenance;
  sourceRunId: string | null;
  supersedesId: string | null;
  approvedDigest: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  createdAt: string | null;
  createdBy: string | null;
  manifest: ContractManifest | null;
  warnings: string[];
  reviewUrl: string;
  mockupUrl: string | null;
  latestSignoff: ContractSignoff | null;
  previousRejection: ContractSignoff | null;
  usages: ContractUsage[];
};

export type ContractDiff = {
  fromDigest: string | null;
  toDigest: string;
  status: "identical" | "breaking" | "non-breaking";
  changes: {
    pointer: string;
    classification: "breaking" | "non-breaking";
    message: string;
  }[];
};

export type ContractDetail = {
  contract: Contract;
  shots: { id: string; path: string; viewport: string; sha256: string; byteSize: number }[];
  history: Contract[];
};

export type ContractViolation = {
  location: string;
  pointer: string;
  expected: string;
  actual: unknown;
  message: string;
};

export function fetchContracts(
  accessToken: string,
  options: { kind?: string; status?: string; subject?: string; limit?: number } = {},
): Promise<ApiResult<Contract[]>> {
  const query = queryString({
    kind: options.kind,
    status: options.status,
    subject: options.subject,
    limit: options.limit,
  });
  return requestJson<{ contracts: Contract[] }>(accessToken, `/api/contracts${query}`).then(
    (result) => mapResult(result, (body) => body.contracts),
  );
}

export function fetchContract(
  accessToken: string,
  contractId: string,
): Promise<ApiResult<ContractDetail>> {
  return requestJson<ContractDetail>(
    accessToken,
    `/api/contracts/${encodeURIComponent(contractId)}`,
  );
}

export function fetchContractDiff(
  accessToken: string,
  contractId: string,
  against?: string,
): Promise<ApiResult<ContractDiff>> {
  const query = queryString({ against });
  return requestJson<ContractDiff>(
    accessToken,
    `/api/contracts/${encodeURIComponent(contractId)}/diff${query}`,
  );
}

export function requestContractReview(
  accessToken: string,
  contractId: string,
): Promise<ApiResult<Contract>> {
  return requestJson<Contract>(
    accessToken,
    `/api/contracts/${encodeURIComponent(contractId)}/request-review`,
    { method: "POST", body: {} },
  );
}

export function approveContract(
  accessToken: string,
  contractId: string,
  payload: {
    comment?: string;
    promoteDerived?: boolean;
    reviewedStates?: string[];
    reviewTrace?: unknown;
  },
): Promise<ApiResult<Contract>> {
  return requestJson<Contract>(
    accessToken,
    `/api/contracts/${encodeURIComponent(contractId)}/approve`,
    { method: "POST", body: payload },
  );
}

export function rejectContract(
  accessToken: string,
  contractId: string,
  comment: string,
): Promise<ApiResult<Contract>> {
  return requestJson<Contract>(
    accessToken,
    `/api/contracts/${encodeURIComponent(contractId)}/reject`,
    { method: "POST", body: { comment } },
  );
}

export function validateContract(
  accessToken: string,
  contractId: string,
  options: { limit?: number; runIds?: string[] } = {},
): Promise<ApiResult<{
  contract: Contract;
  results: { runId: string; verdict: ContractVerdict; violations: ContractViolation[] }[];
}>> {
  return requestJson(
    accessToken,
    `/api/contracts/${encodeURIComponent(contractId)}/validate`,
    { method: "POST", body: options },
  );
}
