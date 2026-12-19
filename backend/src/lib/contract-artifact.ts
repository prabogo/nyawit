import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

import { canonicalJson, sha256Hex } from "./evidence";
import { ContractIngestError } from "./contract-ingest";
import {
  normaliseOperationPath,
  operationSubject,
  parseOperationSubject,
  type ApiSchemaPair,
  type GraphqlContractArtifact,
} from "./contract-model";

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch"] as const;

type JsonSchema = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function makeAjv(): Ajv2020 {
  const ajv = new Ajv2020({
    strict: false,
    allErrors: true,
    validateFormats: true,
  });
  addFormats(ajv);
  return ajv;
}

export function compileSchema(schema: unknown, label: string): Record<string, unknown> {
  if (!isRecord(schema)) {
    throw new ContractIngestError(422, `${label} must be a JSON Schema object`);
  }
  try {
    const ajv = makeAjv();
    ajv.compile(schema);
  } catch (error) {
    throw new ContractIngestError(
      422,
      `${label} is not a valid JSON Schema: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return schema;
}

export function normalizeApiArtifact(artifact: unknown): ApiSchemaPair[] {
  if (!isRecord(artifact)) {
    throw new ContractIngestError(422, "An API contract document must be a JSON object");
  }

  if (typeof artifact.openapi === "string" && isRecord(artifact.paths)) {
    return normalizeOpenApi(artifact);
  }

  const operation = artifact.operation;
  if (typeof operation !== "string" || operation.trim() === "") {
    throw new ContractIngestError(422, "An API contract needs an operation such as POST /checkout");
  }
  const parsed = parseOperationSubject(
    operation.trim().startsWith("op:") ? operation.trim() : `op:${operation.trim()}`,
  );
  if (!parsed) {
    throw new ContractIngestError(422, "An API operation must look like POST /checkout");
  }
  if (!isRecord(artifact.responses) || Object.keys(artifact.responses).length === 0) {
    throw new ContractIngestError(422, "An API contract needs at least one response schema");
  }
  const request = isRecord(artifact.request) ? artifact.request : {};
  const body = request.body === undefined ? undefined : compileSchema(request.body, "request.body");
  const requestHeaders = normalizeHeaderSchemas(request.headers, "request.headers");
  const responses: Record<string, Record<string, unknown>> = {};
  for (const [status, schema] of Object.entries(artifact.responses)) {
    responses[normalizeStatusKey(status)] = normalizeResponseEntry(schema, `responses.${status}`);
  }
  const pair: ApiSchemaPair = {
    operation: operationSubject(parsed.method, parsed.path),
    request: {
      ...(body ? { body } : {}),
      ...(requestHeaders ? { headers: requestHeaders } : {}),
    },
    responses,
  };
  if (isRecord(artifact.responseHeaders)) {
    const responseHeaders: Record<string, Record<string, Record<string, unknown>>> = {};
    for (const [status, headers] of Object.entries(artifact.responseHeaders)) {
      const normalized = normalizeHeaderSchemas(headers, `responseHeaders.${status}`);
      if (normalized) {
        responseHeaders[normalizeStatusKey(status)] = normalized;
      }
    }
    if (Object.keys(responseHeaders).length > 0) {
      pair.responseHeaders = responseHeaders;
    }
  }
  return [pair];
}

function normalizeStatusKey(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === "default") {
    return "default";
  }
  if (/^[1-5]xx$/i.test(trimmed)) {
    return `${trimmed[0]}XX`;
  }
  if (/^[1-5]\d\d$/.test(trimmed)) {
    return trimmed;
  }
  throw new ContractIngestError(422, `Invalid response status key: ${raw}`);
}

function normalizeResponseEntry(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new ContractIngestError(422, `${label} must be a schema object`);
  }
  if (typeof value.body === "object" && value.body !== null && !Array.isArray(value.body)) {
    return compileSchema(value.body, `${label}.body`);
  }
  return compileSchema(value, label);
}

function normalizeHeaderSchemas(
  value: unknown,
  label: string,
): Record<string, Record<string, unknown>> | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!isRecord(value)) {
    throw new ContractIngestError(422, `${label} must be an object`);
  }
  const out: Record<string, Record<string, unknown>> = {};
  for (const [name, schema] of Object.entries(value)) {
    out[name.toLowerCase()] = compileSchema(schema, `${label}.${name}`);
  }
  return out;
}

function schemaFromContent(content: unknown): Record<string, unknown> | undefined {
  if (!isRecord(content)) {
    return undefined;
  }
  const entry =
    content["application/json"] ??
    content["application/*+json"] ??
    Object.values(content).find(
      (candidate) =>
        isRecord(candidate) &&
        typeof candidate.schema === "object" &&
        candidate.schema !== null,
    );
  if (!isRecord(entry) || entry.schema === undefined) {
    return undefined;
  }
  return compileSchema(entry.schema, "OpenAPI schema");
}

function normalizeOpenApi(document: Record<string, unknown>): ApiSchemaPair[] {
  const paths = document.paths;
  if (!isRecord(paths)) {
    throw new ContractIngestError(422, "The OpenAPI document has no paths");
  }
  const pairs: ApiSchemaPair[] = [];
  for (const [path, pathItem] of Object.entries(paths)) {
    if (!isRecord(pathItem)) {
      continue;
    }
    for (const method of METHODS) {
      const operation = pathItem[method];
      if (!isRecord(operation)) {
        continue;
      }
      const requestBody = operation.requestBody;
      let body: Record<string, unknown> | undefined;
      if (isRecord(requestBody) && isRecord(requestBody.content)) {
        body = schemaFromContent(requestBody.content);
      }
      const headers: Record<string, Record<string, unknown>> = {};
      if (Array.isArray(operation.parameters)) {
        for (const parameter of operation.parameters) {
          if (!isRecord(parameter) || parameter.in !== "header" || typeof parameter.name !== "string") {
            continue;
          }
          const schema = parameter.schema;
          if (isRecord(schema)) {
            headers[parameter.name.toLowerCase()] = compileSchema(schema, `parameter ${parameter.name}`);
          }
        }
      }
      const responses: Record<string, Record<string, unknown>> = {};
      if (isRecord(operation.responses)) {
        for (const [status, rawResponse] of Object.entries(operation.responses)) {
          if (isRecord(rawResponse) && rawResponse.content !== undefined) {
            const schema = schemaFromContent(rawResponse.content);
            if (schema) {
              responses[normalizeStatusKey(status)] = schema;
            }
          } else if (isRecord(rawResponse) && rawResponse.schema !== undefined) {
            responses[normalizeStatusKey(status)] = compileSchema(rawResponse.schema, `response ${status}`);
          }
        }
      }
      if (Object.keys(responses).length === 0) {
        throw new ContractIngestError(422, `OpenAPI operation ${method.toUpperCase()} ${path} has no response schemas`);
      }
      pairs.push({
        operation: operationSubject(method, normaliseOperationPath(path)),
        request: {
          ...(body ? { body } : {}),
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
        },
        responses,
        document: { openapi: document.openapi, info: document.info },
      });
    }
  }
  if (pairs.length === 0) {
    throw new ContractIngestError(422, "The OpenAPI document contains no operations");
  }
  return pairs;
}

export function normalizeGraphqlArtifact(artifact: unknown): GraphqlContractArtifact {
  if (typeof artifact === "string") {
    const sdl = artifact.trim();
    if (sdl === "") {
      throw new ContractIngestError(422, "The GraphQL SDL cannot be empty");
    }
    return { sdl };
  }
  if (!isRecord(artifact) || typeof artifact.sdl !== "string" || artifact.sdl.trim() === "") {
    throw new ContractIngestError(422, "A GraphQL contract needs an SDL document");
  }
  const operations: Record<string, Record<string, unknown>> = {};
  if (isRecord(artifact.operations)) {
    for (const [name, schema] of Object.entries(artifact.operations)) {
      operations[name] = compileSchema(schema, `operations.${name}`);
    }
  }
  return { sdl: artifact.sdl.trim(), ...(Object.keys(operations).length > 0 ? { operations } : {}) };
}

export function artifactDigest(artifact: unknown): string {
  return sha256Hex(canonicalJson(artifact));
}

export function validateSchemaDocument(schema: unknown): boolean {
  try {
    const ajv = makeAjv();
    return Boolean(ajv.validateSchema(schema as never));
  } catch {
    return false;
  }
}

export function createAjv(): Ajv2020 {
  return makeAjv();
}

export type { JsonSchema };
