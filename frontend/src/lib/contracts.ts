import type { Contract, ContractKind, ContractStatus, ContractVerdict } from "./contracts-api";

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

export const CONTRACT_VERDICT_LABELS: Record<ContractVerdict, string> = {
  met: "Met",
  contract_missing: "Contract missing",
  contract_stale: "Contract stale",
  contract_violation: "Contract violation",
  drifted: "Drifted",
  rehearsal: "Rehearsal",
};

export function contractStatusTone(
  status: ContractStatus,
): "default" | "success" | "warning" | "error" | "info" {
  switch (status) {
    case "approved":
      return "success";
    case "in_review":
      return "info";
    case "rejected":
      return "error";
    case "stale":
      return "warning";
    default:
      return "default";
  }
}

export function contractQueueGroups(contracts: readonly Contract[]): {
  awaitingReview: Contract[];
  other: Contract[];
} {
  return {
    awaitingReview: contracts.filter((contract) => contract.status === "in_review"),
    other: contracts.filter((contract) => contract.status !== "in_review"),
  };
}

export function contractLabel(contract: Pick<Contract, "kind" | "subject">): string {
  return `${CONTRACT_KIND_LABELS[contract.kind]} · ${contract.subject}`;
}

export function contractArtifactJson(contract: Contract): string {
  return JSON.stringify(contract.artifact, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringExample(format: unknown): string {
  switch (format) {
    case "date-time":
      return "2026-01-01T00:00:00.000Z";
    case "date":
      return "2026-01-01";
    case "time":
      return "00:00:00";
    case "email":
      return "user@example.com";
    case "uuid":
      return "00000000-0000-4000-8000-000000000000";
    case "uri":
    case "url":
      return "https://example.com";
    case "hostname":
      return "example.com";
    case "ipv4":
      return "127.0.0.1";
    case "ipv6":
      return "::1";
    default:
      return "string";
  }
}

function schemaExampleValue(schema: unknown, depth: number): unknown {
  if (depth > 12) {
    return null;
  }
  if (!isRecord(schema) || Object.keys(schema).length === 0) {
    return "string";
  }
  if (schema.example !== undefined) {
    return schema.example;
  }
  if (Array.isArray(schema.examples) && schema.examples.length > 0) {
    return schema.examples[0];
  }
  if (schema.default !== undefined) {
    return schema.default;
  }
  if ("const" in schema) {
    return schema.const;
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum[0];
  }
  for (const key of ["allOf", "oneOf", "anyOf"] as const) {
    const variants = schema[key];
    if (!Array.isArray(variants) || variants.length === 0) {
      continue;
    }
    const values = variants.map((variant) => schemaExampleValue(variant, depth + 1));
    if (key === "allOf" && values.every(isRecord)) {
      return Object.assign({}, ...values);
    }
    return values[0];
  }

  const rawType = schema.type;
  let type: string | undefined;
  if (typeof rawType === "string") {
    type = rawType;
  } else if (Array.isArray(rawType)) {
    type = rawType.find(
      (entry): entry is string => typeof entry === "string" && entry !== "null",
    );
    if (!type && rawType.includes("null")) {
      return null;
    }
  }
  if (!type) {
    if (schema.properties !== undefined || schema.additionalProperties !== undefined) {
      type = "object";
    } else if (schema.items !== undefined || schema.prefixItems !== undefined) {
      type = "array";
    }
  }

  switch (type) {
    case "string":
      return stringExample(schema.format);
    case "integer": {
      const minimum = schema.minimum;
      return typeof minimum === "number" ? Math.ceil(minimum) : 0;
    }
    case "number": {
      const minimum = schema.minimum;
      return typeof minimum === "number" ? minimum : 0;
    }
    case "boolean":
      return true;
    case "null":
      return null;
    case "array": {
      if (Array.isArray(schema.prefixItems)) {
        return schema.prefixItems.map((item) => schemaExampleValue(item, depth + 1));
      }
      if (Array.isArray(schema.items)) {
        return schema.items.map((item) => schemaExampleValue(item, depth + 1));
      }
      if (schema.items !== undefined) {
        return [schemaExampleValue(schema.items, depth + 1)];
      }
      return [];
    }
    case "object":
    default: {
      if (type === undefined) {
        return "string";
      }
      const result: Record<string, unknown> = {};
      const properties = isRecord(schema.properties) ? schema.properties : {};
      for (const [key, property] of Object.entries(properties)) {
        result[key] = schemaExampleValue(property, depth + 1);
      }
      const required = Array.isArray(schema.required)
        ? schema.required.filter((entry): entry is string => typeof entry === "string")
        : [];
      for (const key of required) {
        if (!(key in result)) {
          result[key] = schemaExampleValue({}, depth + 1);
        }
      }
      if (
        Object.keys(properties).length === 0 &&
        isRecord(schema.additionalProperties)
      ) {
        result.key = schemaExampleValue(schema.additionalProperties, depth + 1);
      }
      return result;
    }
  }
}

export function schemaExample(schema: unknown): unknown {
  return schemaExampleValue(schema, 0);
}

function headerExamples(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).map(([name, schema]) => [name, schemaExample(schema)]),
  );
}

export type ApiContractExamples = {
  request: {
    hasBody: boolean;
    body: unknown;
    headers: Record<string, unknown>;
  };
  responses: {
    status: string;
    body: unknown;
    headers: Record<string, unknown>;
  }[];
};

export function apiContractExamples(contract: Contract): ApiContractExamples {
  const artifact = isRecord(contract.artifact) ? contract.artifact : {};
  const request = isRecord(artifact.request) ? artifact.request : {};
  const responses = isRecord(artifact.responses) ? artifact.responses : {};
  const responseHeaders = isRecord(artifact.responseHeaders)
    ? artifact.responseHeaders
    : {};
  return {
    request: {
      hasBody: request.body !== undefined,
      body: schemaExample(request.body),
      headers: headerExamples(request.headers),
    },
    responses: Object.entries(responses).map(([status, schema]) => ({
      status,
      body: schemaExample(schema),
      headers: headerExamples(responseHeaders[status]),
    })),
  };
}

export type ApiOperationRow = {
  status: string;
  required: string[];
  fields: string[];
};

export function apiContractRows(contract: Contract): ApiOperationRow[] {
  const artifact = contract.artifact as {
    responses?: Record<string, Record<string, unknown>>;
  };
  const responses = artifact.responses ?? {};
  return Object.entries(responses).map(([status, schema]) => {
    const properties =
      schema && typeof schema === "object" && !Array.isArray(schema)
        ? (schema.properties as Record<string, unknown> | undefined) ?? {}
        : {};
    const required =
      schema && typeof schema === "object" && !Array.isArray(schema)
        ? ((schema.required as unknown[] | undefined) ?? []).filter(
            (entry): entry is string => typeof entry === "string",
          )
        : [];
    return {
      status,
      required,
      fields: Object.keys(properties),
    };
  });
}

export function manifestStates(contract: Contract): string[] {
  return contract.manifest?.states ?? [];
}

export function isDerived(contract: Contract): boolean {
  return contract.provenance === "derived";
}

function normaliseOperationPath(path: string): string {
  const trimmed = path.trim();
  if (trimmed === "") {
    return "/";
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function operationSubjectForMetadata(metadata: Record<string, unknown>): string | null {
  const operation = metadata.operation;
  if (typeof operation === "string" && operation.trim() !== "") {
    const trimmed = operation.trim();
    if (trimmed.startsWith("op:")) {
      return trimmed;
    }
    const match = /^([A-Za-z]+)\s+(.+)$/.exec(trimmed);
    return match
      ? `op:${match[1]!.toUpperCase()} ${normaliseOperationPath(match[2]!)}`
      : trimmed;
  }
  const test = metadata.test;
  if (test && typeof test === "object" && !Array.isArray(test)) {
    const record = test as Record<string, unknown>;
    if (
      record.type === "api" &&
      typeof record.method === "string" &&
      typeof record.url === "string" &&
      record.url.startsWith("/")
    ) {
      return `op:${record.method.toUpperCase()} ${normaliseOperationPath(
        record.url.split("?")[0] ?? record.url,
      )}`;
    }
  }
  return null;
}

export function contractsForSpec<
  T extends Pick<Contract, "subject"> & { usages?: Contract["usages"] },
>(
  contracts: readonly T[],
  spec: { id: string; metadata?: Record<string, unknown> },
): T[] {
  const prefix = `spec:${spec.id}:`;
  const operation = operationSubjectForMetadata(spec.metadata ?? {});
  return contracts.filter((contract) => {
    if (contract.subject.startsWith(prefix)) {
      return true;
    }
    if (contract.usages?.some((usage) => usage.specId === spec.id)) {
      return true;
    }
    return operation !== null && contract.subject === operation;
  });
}
