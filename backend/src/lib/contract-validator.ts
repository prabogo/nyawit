import { createAjv } from "./contract-artifact";
import type {
  ApiSchemaPair,
  Contract,
  ContractViolation,
  GraphqlContractArtifact,
} from "./contract-model";
import { parseOperationSubject } from "./contract-model";
import type { HttpCall } from "./suite-model";

type Schema = Record<string, unknown>;

const REDACTED = "[REDACTED]";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function operationPathMatches(template: string, pathname: string): boolean {
  const normalizedTemplate = template.startsWith("/") ? template : `/${template}`;
  const source = normalizedTemplate
    .split(/(\{[^}/]+\}|:[A-Za-z_][A-Za-z0-9_]*)/g)
    .map((part) =>
      part.startsWith("{") || part.startsWith(":") ? "[^/]+" : escapeRegExp(part),
    )
    .join("");
  const regex = new RegExp(`^${source}/?$`);
  return regex.test(pathname);
}

function pathnameOf(url: string): string {
  try {
    return new URL(url, "http://nyawit.local").pathname;
  } catch {
    return url.split("?")[0] ?? url;
  }
}

export function statusSchemaKey(status: number | null): string[] {
  if (status === null) {
    return [];
  }
  return [String(status), `${Math.floor(status / 100)}XX`, "default"];
}

function selectResponseSchema(
  responses: Record<string, Schema>,
  status: number | null,
): { key: string; schema: Schema } | null {
  for (const key of statusSchemaKey(status)) {
    const schema = responses[key];
    if (schema) {
      return { key, schema };
    }
  }
  const lower = Object.keys(responses).find((key) =>
    statusSchemaKey(status).some((candidate) => candidate.toLowerCase() === key.toLowerCase()),
  );
  if (lower) {
    return { key: lower, schema: responses[lower]! };
  }
  return null;
}

function decodePointerSegment(segment: string): string {
  return segment.replace(/~1/g, "/").replace(/~0/g, "~");
}

function valueAtPointer(root: unknown, pointer: string): unknown {
  if (pointer === "") {
    return root;
  }
  let current: unknown = root;
  for (const raw of pointer.split("/").filter((part) => part !== "")) {
    const segment = decodePointerSegment(raw);
    if (Array.isArray(current)) {
      current = current[Number(segment)];
    } else if (isRecord(current)) {
      current = current[segment];
    } else {
      return undefined;
    }
  }
  return current;
}

function redactedAlong(root: unknown, pointer: string): boolean {
  if (valueAtPointer(root, pointer) === REDACTED) {
    return true;
  }
  let current: unknown = root;
  for (const raw of pointer.split("/").filter((part) => part !== "")) {
    if (current === REDACTED) {
      return true;
    }
    const segment = decodePointerSegment(raw);
    if (Array.isArray(current)) {
      current = current[Number(segment)];
    } else if (isRecord(current)) {
      current = current[segment];
    } else {
      return false;
    }
  }
  return current === REDACTED;
}

function parseBody(raw: string | null | undefined): unknown {
  if (raw === null || raw === undefined) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return "";
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return raw;
  }
}

function validateAgainstSchema(
  ajv: ReturnType<typeof createAjv>,
  schema: Schema,
  value: unknown,
  location: "request" | "response",
  root: unknown,
  basePointer: string,
): ContractViolation[] {
  let validate: ReturnType<typeof ajv.compile>;
  try {
    validate = ajv.compile(schema);
  } catch (error) {
    return [
      {
        location,
        pointer: basePointer,
        expected: "a valid JSON Schema",
        actual: error instanceof Error ? error.message : String(error),
        message: "The contract schema could not be compiled",
      },
    ];
  }
  if (validate(value)) {
    return [];
  }
  const violations: ContractViolation[] = [];
  for (const error of validate.errors ?? []) {
    const instancePath = error.instancePath ?? "";
    const params = (error.params ?? {}) as Record<string, unknown>;
    const missing =
      typeof params.missingProperty === "string" ? `/${params.missingProperty}` : "";
    const additional =
      typeof params.additionalProperty === "string"
        ? `/${params.additionalProperty}`
        : "";
    const pointer = `${instancePath}${missing}${additional}`;
    if (redactedAlong(root, pointer) || redactedAlong(root, instancePath)) {
      continue;
    }
    const displayPointer = `${basePointer}${pointer}`;
    violations.push({
      location,
      pointer: displayPointer,
      expected: describeExpected(error.keyword, params, error.message ?? "valid value"),
      actual: valueAtPointer(root, pointer),
      message: `${displayPointer}: ${error.message ?? "does not match the schema"}`,
    });
  }
  return violations;
}

function describeExpected(
  keyword: string,
  params: Record<string, unknown>,
  fallback: string,
): string {
  if (keyword === "type" && typeof params.type === "string") {
    return params.type;
  }
  if (keyword === "required" && typeof params.missingProperty === "string") {
    return `required field ${params.missingProperty}`;
  }
  if (keyword === "enum" && Array.isArray(params.allowedValues)) {
    return `one of ${params.allowedValues.map(String).join(", ")}`;
  }
  if (keyword === "minimum" && typeof params.limit === "number") {
    return `>= ${params.limit}`;
  }
  if (keyword === "minItems" && typeof params.limit === "number") {
    return `at least ${params.limit} items`;
  }
  return fallback;
}

function headerValue(headers: Record<string, string> | null | undefined, name: string): string | undefined {
  if (!headers) {
    return undefined;
  }
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return value;
    }
  }
  return undefined;
}

function validateHeaders(
  ajv: ReturnType<typeof createAjv>,
  schemas: Record<string, Schema>,
  headers: Record<string, string> | null | undefined,
  location: "request" | "response",
): ContractViolation[] {
  const violations: ContractViolation[] = [];
  for (const [name, schema] of Object.entries(schemas)) {
    const value = headerValue(headers, name);
    if (value === REDACTED) {
      continue;
    }
    const actual = value === undefined ? null : value;
    if (value === undefined) {
      violations.push({
        location: "header",
        pointer: `${location}/headers/${name}`,
        expected: "declared header",
        actual: null,
        message: `Missing declared ${location} header ${name}`,
      });
      continue;
    }
    violations.push(
      ...validateAgainstSchema(ajv, schema, actual, location, actual, `${location}/headers/${name}`),
    );
  }
  return violations;
}

export type ValidationResult = {
  verdict: "met" | "contract_violation";
  violations: ContractViolation[];
  matchedCalls: number;
};

export function validateApiContract(
  contract: Pick<Contract, "kind" | "artifact" | "subject">,
  calls: readonly HttpCall[],
): ValidationResult {
  const artifact = contract.artifact as ApiSchemaPair;
  const operation = parseOperationSubject(contract.subject) ?? parseOperationSubject(artifact.operation);
  if (!operation) {
    return {
      verdict: "contract_violation",
      violations: [
        {
          location: "status",
          pointer: "operation",
          expected: "METHOD /path",
          actual: contract.subject,
          message: "The contract subject is not an operation",
        },
      ],
      matchedCalls: 0,
    };
  }
  const ajv = createAjv();
  const matching = calls.filter(
    (call) =>
      call.method.toUpperCase() === operation.method &&
      operationPathMatches(operation.path, pathnameOf(call.url)),
  );
  if (matching.length === 0) {
    return {
      verdict: "contract_violation",
      violations: [
        {
          location: "status",
          pointer: "operation",
          expected: `${operation.method} ${operation.path}`,
          actual: "no captured call",
          message: `No captured HTTP call matched ${operation.method} ${operation.path}`,
        },
      ],
      matchedCalls: 0,
    };
  }

  const violations: ContractViolation[] = [];
  for (const call of matching) {
    if (call.error) {
      violations.push({
        location: "status",
        pointer: "status",
        expected: "a completed HTTP response",
        actual: call.error,
        message: `Captured call failed: ${call.error}`,
      });
      continue;
    }
    const selected = selectResponseSchema(artifact.responses ?? {}, call.status);
    if (!selected) {
      violations.push({
        location: "status",
        pointer: "status",
        expected: `one of ${Object.keys(artifact.responses ?? {}).join(", ") || "declared statuses"}`,
        actual: call.status,
        message: `Status ${call.status ?? "unknown"} is not declared by the contract`,
      });
      continue;
    }
    const requestBody = artifact.request?.body;
    if (requestBody) {
      const parsed = parseBody(call.requestBody);
      violations.push(
        ...validateAgainstSchema(ajv, requestBody, parsed, "request", parsed, "request"),
      );
    }
    if (artifact.request?.headers) {
      violations.push(
        ...validateHeaders(ajv, artifact.request.headers, call.requestHeaders, "request"),
      );
    }
    const parsedResponse = parseBody(call.responseBody);
    violations.push(
      ...validateAgainstSchema(ajv, selected.schema, parsedResponse, "response", parsedResponse, "response"),
    );
    const responseHeaders = artifact.responseHeaders?.[selected.key];
    if (responseHeaders) {
      violations.push(
        ...validateHeaders(ajv, responseHeaders, call.responseHeaders, "response"),
      );
    }
  }
  return {
    verdict: violations.length === 0 ? "met" : "contract_violation",
    violations,
    matchedCalls: matching.length,
  };
}

export function validateGraphqlContract(
  contract: Pick<Contract, "artifact" | "subject">,
  calls: readonly HttpCall[],
): ValidationResult {
  const artifact = contract.artifact as GraphqlContractArtifact;
  const operations = artifact.operations ?? {};
  const operationName = contract.subject.startsWith("op:")
    ? contract.subject.slice(3).trim()
    : contract.subject;
  const matching = calls.filter((call) => {
    if (call.method.toUpperCase() !== "POST") {
      return false;
    }
    const body = call.requestBody ?? "";
    return body.includes(operationName);
  });
  if (matching.length === 0) {
    return {
      verdict: "contract_violation",
      violations: [
        {
          location: "request",
          pointer: "operation",
          expected: operationName,
          actual: "no captured call",
          message: `No captured GraphQL call matched operation ${operationName}`,
        },
      ],
      matchedCalls: 0,
    };
  }
  const schema = operations[operationName];
  if (!schema) {
    return { verdict: "met", violations: [], matchedCalls: matching.length };
  }
  const ajv = createAjv();
  const violations: ContractViolation[] = [];
  for (const call of matching) {
    const parsed = parseBody(call.responseBody);
    violations.push(
      ...validateAgainstSchema(ajv, schema, parsed, "response", parsed, "response"),
    );
  }
  return {
    verdict: violations.length === 0 ? "met" : "contract_violation",
    violations,
    matchedCalls: matching.length,
  };
}
