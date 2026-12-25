export const CONTRACT_KINDS = ["ui-mockup", "api-schema", "graphql-schema"] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];

export const CONTRACT_STATUSES = [
  "draft",
  "in_review",
  "approved",
  "rejected",
  "stale",
] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

export const CONTRACT_PROVENANCES = ["authored", "derived", "imported"] as const;
export type ContractProvenance = (typeof CONTRACT_PROVENANCES)[number];

export const CONTRACT_VERDICTS = [
  "met",
  "contract_missing",
  "contract_stale",
  "contract_violation",
  "drifted",
  "rehearsal",
] as const;
export type ContractVerdict = (typeof CONTRACT_VERDICTS)[number];

export const CONTRACT_STATUS_LABELS: Record<ContractStatus, string> = {
  draft: "Draft",
  in_review: "In review",
  approved: "Approved",
  rejected: "Rejected",
  stale: "Stale",
};

export const CONTRACT_KIND_LABELS: Record<ContractKind, string> = {
  "ui-mockup": "UI mockup",
  "api-schema": "API schema",
  "graphql-schema": "GraphQL schema",
};

export type DesignManifestRoute = {
  path: string;
  label?: string;
};

export type DesignManifest = {
  name: string;
  routes: DesignManifestRoute[];
  viewports: string[];
  states: string[];
  testIds: string[];
};

export type ApiSchemaPair = {
  operation: string;
  request: {
    body?: Record<string, unknown>;
    headers?: Record<string, Record<string, unknown>>;
  };
  responses: Record<string, Record<string, unknown>>;
  responseHeaders?: Record<string, Record<string, Record<string, unknown>>>;
  document?: unknown;
};

export type GraphqlContractArtifact = {
  sdl: string;
  operations?: Record<string, Record<string, unknown>>;
};

export type ContractArtifact = DesignManifest | ApiSchemaPair | GraphqlContractArtifact;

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
  schemaVersion: string;
  digest: string;
  artifactRef: string;
  artifact: ContractArtifact | Record<string, unknown>;
  status: ContractStatus;
  provenance: ContractProvenance;
  sourceRunId: string | null;
  supersedesId: string | null;
  createdBy: string | null;
  createdAt: string | null;
  approvedDigest: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  manifest: DesignManifest | null;
  warnings: string[];
  reviewUrl: string;
  mockupUrl: string | null;
  latestSignoff: ContractSignoff | null;
  previousRejection: ContractSignoff | null;
  usages: ContractUsage[];
};

export type ContractShot = {
  id: string;
  contractId: string;
  path: string;
  viewport: string;
  sha256: string;
  byteSize: number;
  capturedAt: string | null;
};

export type ContractViolation = {
  location: "status" | "request" | "response" | "header" | "content-type";
  pointer: string;
  expected: string;
  actual: unknown;
  message: string;
};

export type ContractDiffChange = {
  pointer: string;
  classification: "breaking" | "non-breaking";
  message: string;
};

export type ContractDiff = {
  fromDigest: string | null;
  toDigest: string;
  status: "identical" | "breaking" | "non-breaking";
  changes: ContractDiffChange[];
};

export type ContractEvaluation = {
  id: string;
  contractId: string;
  runId: string | null;
  specId: string | null;
  verdict: ContractVerdict;
  violations: ContractViolation[];
  artifactDigest: string | null;
  createdAt: string | null;
};

export function isContractKind(value: string): value is ContractKind {
  return (CONTRACT_KINDS as readonly string[]).includes(value);
}

export function isContractStatus(value: string): value is ContractStatus {
  return (CONTRACT_STATUSES as readonly string[]).includes(value);
}

export function isContractProvenance(value: string): value is ContractProvenance {
  return (CONTRACT_PROVENANCES as readonly string[]).includes(value);
}

export function isContractVerdict(value: string): value is ContractVerdict {
  return (CONTRACT_VERDICTS as readonly string[]).includes(value);
}

export function uiSubject(specId: string, route: string): string {
  return `spec:${specId}:${route}`;
}

export function mockupSubject(digest: string): string {
  return `mockup:${digest}`;
}

export function parseUiSubject(subject: string): {
  specId: string;
  route: string;
} | null {
  if (!subject.startsWith("spec:")) {
    return null;
  }
  const rest = subject.slice(5);
  const separator = rest.indexOf(":");
  if (separator <= 0 || separator === rest.length - 1) {
    return null;
  }
  return {
    specId: rest.slice(0, separator),
    route: rest.slice(separator + 1),
  };
}

export function operationSubject(method: string, path: string): string {
  return `op:${method.toUpperCase()} ${normaliseOperationPath(path)}`;
}

export function normaliseOperationPath(path: string): string {
  const trimmed = path.trim();
  if (trimmed === "") {
    return "/";
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export function parseOperationSubject(subject: string): {
  method: string;
  path: string;
} | null {
  if (!subject.startsWith("op:")) {
    return null;
  }
  const rest = subject.slice(3).trim();
  const space = rest.indexOf(" ");
  if (space <= 0) {
    return null;
  }
  const method = rest.slice(0, space).toUpperCase();
  const path = normaliseOperationPath(rest.slice(space + 1));
  return { method, path };
}

export function blueprintKindForBuilder(builder: unknown): ContractKind | null {
  if (builder === "ui-scenario") return "ui-mockup";
  if (builder === "api") return "api-schema";
  if (builder === "graphql") return "graphql-schema";
  return null;
}

export const SPEC_SURFACES = ["ui", "api", "graphql", "custom"] as const;
export type SpecSurface = (typeof SPEC_SURFACES)[number];

export function specSurfaceForMetadata(metadata: unknown): SpecSurface {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return "custom";
  }
  const builder = (metadata as Record<string, unknown>).builder;
  if (builder === "ui-scenario") return "ui";
  if (builder === "api") return "api";
  if (builder === "graphql") return "graphql";
  return "custom";
}

export function selectorsForScenario(metadata: Record<string, unknown>): string[] {
  const scenario = metadata.scenario;
  if (!Array.isArray(scenario)) {
    return [];
  }
  const selectors = new Set<string>();
  for (const step of scenario) {
    if (!step || typeof step !== "object") {
      continue;
    }
    const record = step as Record<string, unknown>;
    if (record.strategy === "testid" && typeof record.target === "string" && record.target !== "") {
      selectors.add(record.target);
    }
    if (
      record.endStrategy === "testid" &&
      typeof record.endTarget === "string" &&
      record.endTarget !== ""
    ) {
      selectors.add(record.endTarget);
    }
  }
  return [...selectors];
}

export function routeForSpec(metadata: Record<string, unknown>): string {
  const route = metadata.route;
  return typeof route === "string" && route.trim() !== "" ? route.trim() : "index.html";
}

export function operationForSpec(metadata: Record<string, unknown>): string | null {
  const operation = metadata.operation;
  if (typeof operation === "string" && operation.trim() !== "") {
    const trimmed = operation.trim();
    if (trimmed.startsWith("op:")) {
      return trimmed;
    }
    const match = /^([A-Za-z]+)\s+(.+)$/.exec(trimmed);
    return match ? operationSubject(match[1]!, match[2]!) : trimmed;
  }
  const test = metadata.test;
  if (test && typeof test === "object") {
    const record = test as Record<string, unknown>;
    if (record.type === "api" && typeof record.method === "string" && typeof record.url === "string") {
      const path = record.url.startsWith("/") ? record.url.split("?")[0]! : null;
      if (path) {
        return operationSubject(record.method, path);
      }
    }
  }
  return null;
}

export function isMockupBaseUrl(baseUrl: string | null | undefined, mockupPublicUrl: string): boolean {
  if (!baseUrl) {
    return false;
  }
  try {
    const candidate = new URL(baseUrl);
    const origin = new URL(mockupPublicUrl);
    return candidate.origin === origin.origin;
  } catch {
    return baseUrl.includes("/mockups/");
  }
}

export function mockupDigestFromBaseUrl(
  baseUrl: string | null | undefined,
): string | null {
  if (!baseUrl) {
    return null;
  }
  const match = /\/mockups\/([a-f0-9]{64})\//.exec(baseUrl);
  if (match) {
    return match[1]!;
  }
  try {
    const segments = new URL(baseUrl).pathname.split("/").filter(Boolean);
    if (segments.length > 0 && /^[a-f0-9]{64}$/.test(segments[0]!)) {
      return segments[0]!;
    }
  } catch {
    const segments = baseUrl.split("/").filter(Boolean);
    if (segments.length > 0 && /^[a-f0-9]{64}$/.test(segments[0]!)) {
      return segments[0]!;
    }
  }
  return null;
}
