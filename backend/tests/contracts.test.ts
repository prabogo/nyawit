import { describe, expect, it } from "bun:test";
import { mkdtemp, rm, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { zipStore } from "../src/lib/evidence";
import { inspectMockupZip, readZipEntries, writeMockupBundle } from "../src/lib/contract-ingest";
import { parseDesignManifest } from "../src/lib/contract-validation";
import { normalizeApiArtifact, normalizeGraphqlArtifact, compileSchema } from "../src/lib/contract-artifact";
import { validateApiContract, operationPathMatches } from "../src/lib/contract-validator";
import { diffContractArtifacts } from "../src/lib/contract-diff";
import { createMockupApp, mockupHeaders } from "../src/lib/mockup-app";
import {
  blueprintKindForBuilder,
  mockupSubject,
  operationForSpec,
  operationSubject,
  parseOperationSubject,
  parseUiSubject,
  selectorsForScenario,
  specSurfaceForMetadata,
  uiSubject,
} from "../src/lib/contract-model";
import { evaluateContractGate, contractPolicyCheck } from "../src/lib/contract-gate";
import type { Contract } from "../src/lib/contract-model";
import type { ContractConfig } from "../src/lib/contract-store";
import type { Spec, Run } from "../src/lib/suite-model";

const manifest = {
  name: "checkout",
  routes: [{ path: "index.html", label: "Cart" }],
  viewports: ["mobile", "desktop"],
  states: ["default", "empty", "loading", "error"],
  testIds: ["cart-item", "checkout-cta"],
};

function zipOf(files: Record<string, string>): Uint8Array {
  const encoder = new TextEncoder();
  return zipStore(
    Object.entries(files).map(([name, content]) => ({
      name,
      data: encoder.encode(content),
    })),
  );
}

function contract(overrides: Partial<Contract> = {}): Contract {
  return {
    id: "contract_1",
    kind: "api-schema",
    subject: "op:POST /checkout",
    schemaVersion: "nyawit.contract/v1",
    digest: "a".repeat(64),
    artifactRef: "a".repeat(64),
    artifact: {
      operation: "op:POST /checkout",
      request: { body: { type: "object", required: ["cartId"] } },
      responses: {
        "200": {
          type: "object",
          required: ["orderId", "total"],
          properties: {
            orderId: { type: "string" },
            total: { type: "number" },
          },
        },
      },
    },
    status: "approved",
    provenance: "authored",
    sourceRunId: null,
    supersedesId: null,
    createdBy: "human",
    createdAt: "2026-01-01T00:00:00.000Z",
    approvedDigest: "a".repeat(64),
    approvedAt: "2026-01-01T00:00:01.000Z",
    approvedBy: "human",
    manifest: null,
    warnings: [],
    reviewUrl: "http://localhost:3000/dashboard/review/contracts/contract_1",
    mockupUrl: null,
    latestSignoff: null,
    previousRejection: null,
    usages: [],
    ...overrides,
  };
}

const config: ContractConfig = {
  mockups: {
    dir: "/tmp/nyawit-mockups-test",
    publicUrl: "http://localhost:8081",
    frameAncestors: "http://localhost:3000",
    maxBytes: 50 * 1024 * 1024,
  },
  portalPublicUrl: "http://localhost:3000",
};

describe("contract model", () => {
  it("builds subjects and parses operations", () => {
    expect(uiSubject("spec_1", "index.html")).toBe("spec:spec_1:index.html");
    expect(mockupSubject("a".repeat(64))).toBe(`mockup:${"a".repeat(64)}`);
    expect(parseUiSubject("spec:spec_1:dashboard.html")).toEqual({
      specId: "spec_1",
      route: "dashboard.html",
    });
    expect(parseUiSubject("mockup:abc")).toBeNull();
    expect(operationSubject("post", "checkout")).toBe("op:POST /checkout");
    expect(parseOperationSubject("op:POST /checkout")).toEqual({
      method: "POST",
      path: "/checkout",
    });
    expect(parseOperationSubject("nope")).toBeNull();
  });

  it("maps blueprint builders to contract kinds", () => {
    expect(blueprintKindForBuilder("ui-scenario")).toBe("ui-mockup");
    expect(blueprintKindForBuilder("api")).toBe("api-schema");
    expect(blueprintKindForBuilder("graphql")).toBe("graphql-schema");
    expect(blueprintKindForBuilder("custom")).toBeNull();
  });

  it("maps spec metadata to a run surface", () => {
    expect(specSurfaceForMetadata({ builder: "ui-scenario" })).toBe("ui");
    expect(specSurfaceForMetadata({ builder: "api" })).toBe("api");
    expect(specSurfaceForMetadata({ builder: "graphql" })).toBe("graphql");
    expect(specSurfaceForMetadata({ builder: "custom" })).toBe("custom");
    expect(specSurfaceForMetadata({})).toBe("custom");
    expect(specSurfaceForMetadata(null)).toBe("custom");
    expect(specSurfaceForMetadata([])).toBe("custom");
  });

  it("extracts testid selectors from scenario steps", () => {
    expect(
      selectorsForScenario({
        scenario: [
          { strategy: "testid", target: "checkout-cta" },
          { strategy: "text", target: "Checkout" },
          { strategy: "testid", target: "row", endStrategy: "testid", endTarget: "drop" },
        ],
      }),
    ).toEqual(["checkout-cta", "row", "drop"]);
  });

  it("reads operation metadata", () => {
    expect(operationForSpec({ operation: "post /checkout" })).toBe("op:POST /checkout");
    expect(operationForSpec({ operation: "op:Checkout" })).toBe("op:Checkout");
    expect(operationForSpec({})).toBeNull();
  });
});

describe("contract manifest validation", () => {
  it("accepts a complete manifest", () => {
    expect(parseDesignManifest(manifest).testIds).toEqual(["cart-item", "checkout-cta"]);
  });

  it("requires empty, loading and error states", () => {
    expect(() => parseDesignManifest({ ...manifest, states: ["default"] })).toThrow();
  });

  it("rejects duplicate test ids and unsafe routes", () => {
    expect(() =>
      parseDesignManifest({ ...manifest, testIds: ["a", "a"] }),
    ).toThrow();
    expect(() =>
      parseDesignManifest({ ...manifest, routes: [{ path: "../index.html" }] }),
    ).toThrow();
  });
});

describe("mockup ingestion", () => {
  it("reads a valid zip and warns about external references", () => {
    const zip = zipOf({
      "index.html": "<link href=\"https://cdn.example.test/app.css\"><div data-testid=\"checkout-cta\"></div>",
      "nyawit-design.json": JSON.stringify(manifest),
    });
    const inspected = inspectMockupZip(zip);
    expect(inspected.entries.map((entry) => entry.path).sort()).toEqual([
      "index.html",
      "nyawit-design.json",
    ]);
    expect(inspected.warnings[0]).toContain("cdn.example.test");
    expect(inspected.digest).toHaveLength(64);
  });

  it("rejects missing index and manifest and unsafe paths", () => {
    expect(() => inspectMockupZip(zipOf({ "nyawit-design.json": JSON.stringify(manifest) }))).toThrow(
      /index\.html/,
    );
    expect(() => inspectMockupZip(zipOf({ "index.html": "<p>x</p>" }))).toThrow(
      /nyawit-design\.json/,
    );
    expect(() => readZipEntries(zipOf({ "../evil.html": "x" }))).toThrow(/Unsafe archive path/);
    expect(() => readZipEntries(zipOf({ "script.exe": "x" }))).toThrow(/not allowed/);
  });

  it("writes an immutable bundle to disk", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nyawit-mockups-"));
    try {
      const zip = zipOf({
        "index.html": "<p>cart</p>",
        "nyawit-design.json": JSON.stringify(manifest),
      });
      const inspected = inspectMockupZip(zip);
      const target = await writeMockupBundle(dir, inspected.digest, inspected.entries);
      expect(await readFile(join(target, "index.html"), "utf8")).toBe("<p>cart</p>");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("mockup serving", () => {
  it("sets a sandboxed CSP with explicit origin sources", () => {
    const headers = mockupHeaders(config.mockups, "index.html");
    const csp = headers.get("content-security-policy") ?? "";
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).toContain("script-src http://localhost:8081");
    expect(csp).not.toContain("'self'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-ancestors http://localhost:3000");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("serves bundle files and blocks traversal", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nyawit-mockups-serve-"));
    try {
      const digest = "b".repeat(64);
      await mkdir(join(dir, digest), { recursive: true });
      await writeFile(join(dir, digest, "index.html"), "<p>mock</p>");
      const app = createMockupApp({ ...config.mockups, dir });
      const ok = await app.request(`/${digest}/index.html`);
      expect(ok.status).toBe(200);
      expect(await ok.text()).toBe("<p>mock</p>");
      expect(ok.headers.get("content-type")).toContain("text/html");
      const missing = await app.request(`/${"c".repeat(64)}/index.html`);
      expect(missing.status).toBe(404);
      const bad = await app.request(`/${digest}/..%2F..%2Fetc%2Fpasswd`);
      expect(bad.status).toBe(400);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("API artifact normalization and validation", () => {
  it("normalizes a schema pair and OpenAPI 3.1", () => {
    const [pair] = normalizeApiArtifact({
      operation: "post /checkout",
      request: { body: { type: "object" } },
      responses: { "200": { type: "object" } },
    });
    expect(pair?.operation).toBe("op:POST /checkout");
    expect(pair?.responses["200"]).toEqual({ type: "object" });

    const openapi = normalizeApiArtifact({
      openapi: "3.1.0",
      info: { title: "Shop" },
      paths: {
        "/checkout": {
          post: {
            requestBody: {
              content: { "application/json": { schema: { type: "object" } } },
            },
            responses: {
              "200": {
                content: { "application/json": { schema: { type: "object" } } },
              },
            },
          },
        },
      },
    });
    expect(openapi.map((entry) => entry.operation)).toEqual(["op:POST /checkout"]);
  });

  it("compiles schemas and normalizes GraphQL", () => {
    expect(compileSchema({ type: "object" }, "body")).toEqual({ type: "object" });
    expect(normalizeGraphqlArtifact("type Query { ok: Boolean }").sdl).toContain("Query");
    expect(() => compileSchema({ type: "nope" }, "body")).toThrow();
  });

  it("matches path templates", () => {
    expect(operationPathMatches("/orders/{id}", "/orders/42")).toBe(true);
    expect(operationPathMatches("/orders/:id", "/orders/42/items")).toBe(false);
    expect(operationPathMatches("/checkout", "/checkout/")).toBe(true);
  });

  it("validates captured calls and emits pointer violations", () => {
    const result = validateApiContract(contract(), [
      {
        method: "POST",
        url: "https://shop.test/checkout?x=1",
        status: 200,
        durationMs: 1,
        requestHeaders: {},
        responseHeaders: {},
        requestBody: JSON.stringify({ cartId: "c1" }),
        responseBody: JSON.stringify({ orderId: "o1", total: "not-number" }),
      },
    ]);
    expect(result.verdict).toBe("contract_violation");
    expect(result.matchedCalls).toBe(1);
    expect(result.violations[0]?.pointer).toBe("response/total");
    expect(result.violations[0]?.expected).toBe("number");
    expect(result.violations[0]?.actual).toBe("not-number");
  });

  it("selects 2XX and default responses and reports undeclared status", () => {
    const wildcard = contract({
      artifact: {
        operation: "op:GET /health",
        request: {},
        responses: { "2XX": { type: "object", required: ["ok"] }, default: { type: "object" } },
      },
      subject: "op:GET /health",
    });
    const ok = validateApiContract(wildcard, [
      { method: "GET", url: "/health", status: 204, durationMs: 1, responseBody: "{}" },
    ]);
    expect(ok.verdict).toBe("contract_violation");
    expect(ok.violations[0]?.pointer).toBe("response/ok");

    const undeclared = validateApiContract(contract(), [
      { method: "POST", url: "/checkout", status: 404, durationMs: 1, responseBody: "{}" },
    ]);
    expect(undeclared.violations[0]?.location).toBe("status");
  });

  it("treats redacted values as unknown", () => {
    const result = validateApiContract(contract(), [
      {
        method: "POST",
        url: "/checkout",
        status: 200,
        durationMs: 1,
        requestBody: JSON.stringify({ cartId: "c1" }),
        responseBody: JSON.stringify({ orderId: "[REDACTED]", total: "[REDACTED]" }),
      },
    ]);
    expect(result.verdict).toBe("met");
  });

  it("reports no matching call", () => {
    const result = validateApiContract(contract(), []);
    expect(result.verdict).toBe("contract_violation");
    expect(result.violations[0]?.pointer).toBe("operation");
  });
});

describe("contract diff", () => {
  it("classifies identical, non-breaking and breaking changes", () => {
    const base = contract();
    expect(diffContractArtifacts(base, base).status).toBe("identical");

    const relaxed = contract({
      digest: "d".repeat(64),
      artifact: {
        ...(base.artifact as Record<string, unknown>),
        responses: {
          "200": {
            type: "object",
            required: ["orderId"],
            properties: {
              orderId: { type: "string" },
              total: { type: "number" },
              note: { type: "string" },
            },
          },
        },
      },
    });
    expect(diffContractArtifacts(base, relaxed).status).toBe("non-breaking");

    const breaking = contract({
      digest: "e".repeat(64),
      artifact: {
        ...(base.artifact as Record<string, unknown>),
        responses: {
          "200": {
            type: "object",
            required: ["orderId", "total", "currency"],
            properties: {
              orderId: { type: "string" },
              total: { type: "number" },
            },
          },
        },
      },
    });
    const diff = diffContractArtifacts(base, breaking);
    expect(diff.status).toBe("breaking");
    expect(diff.changes.some((change) => change.classification === "breaking")).toBe(true);
  });
});

describe("contract gate", () => {
  const spec = {
    id: "spec_1",
    suiteId: "suite_1",
    suiteKey: "demo",
    path: "e2e/Checkout.spec.ts",
    name: "Checkout",
    description: null,
    stage: "green",
    sizeBytes: 10,
    checksum: "x",
    lastStatus: null,
    lastRunAt: null,
    createdAt: null,
    updatedAt: null,
    content: "",
    env: {},
    envByEnvironment: {},
    metadata: {
      builder: "api",
      operation: "POST /checkout",
    },
    versions: [],
    createdBy: null,
    updatedBy: null,
  } satisfies Spec;

  const run = {
    id: "run_1",
    specId: "spec_1",
    suiteId: "suite_1",
    status: "passed",
    createdAt: "2026-01-02T00:00:00.000Z",
    startedAt: "2026-01-02T00:00:00.000Z",
    baseUrl: "https://shop.test",
    tests: [
      {
        id: "t1",
        ordinal: 0,
        title: "works",
        fullTitle: "works",
        state: "passed",
        durationMs: 1,
        errorMessage: null,
        errorStack: null,
        requests: [
          {
            method: "POST",
            url: "https://shop.test/checkout",
            status: 200,
            requestBody: JSON.stringify({ cartId: "c1" }),
            responseBody: JSON.stringify({ orderId: "o1", total: 2 }),
          },
        ],
        screenshots: [],
      },
    ],
  } as unknown as Run;

  it("passes when an approved contract validates the captured calls", async () => {
    const result = await evaluateContractGate(
      {
        mockupPublicUrl: config.mockups.publicUrl,
        contracts: {
          getBySubject: async () => contract(),
          getForUiSpec: async () => contract(),
          validateRun: async () => ({ verdict: "met", violations: [] }),
        },
      },
      spec,
      run,
    );
    expect(result.verdict).toBe("met");
    expect(contractPolicyCheck(result)?.ok).toBe(true);
  });

  it("distinguishes missing and stale contracts", async () => {
    const missing = await evaluateContractGate(
      {
        mockupPublicUrl: config.mockups.publicUrl,
        contracts: {
          getBySubject: async () => null,
          getForUiSpec: async () => null,
          validateRun: async () => ({ verdict: "met", violations: [] }),
        },
      },
      spec,
      run,
    );
    expect(missing.verdict).toBe("contract_missing");

    const staleContract = contract({ approvedAt: "2026-01-03T00:00:00.000Z" });
    const stale = await evaluateContractGate(
      {
        mockupPublicUrl: config.mockups.publicUrl,
        contracts: {
          getBySubject: async () => staleContract,
          getForUiSpec: async () => staleContract,
          validateRun: async () => ({ verdict: "met", violations: [] }),
        },
      },
      spec,
      run,
    );
    expect(stale.verdict).toBe("contract_stale");
  });

  it("reports violations and rehearsal", async () => {
    const violated = await evaluateContractGate(
      {
        mockupPublicUrl: config.mockups.publicUrl,
        contracts: {
          getBySubject: async () => contract(),
          getForUiSpec: async () => contract(),
          validateRun: async () => ({
            verdict: "contract_violation" as const,
            violations: [
              {
                location: "response" as const,
                pointer: "response/total",
                expected: "number",
                actual: "x",
                message: "response/total: expected number",
              },
            ],
          }),
        },
      },
      spec,
      run,
    );
    expect(violated.verdict).toBe("contract_violation");
    expect(contractPolicyCheck(violated)?.ok).toBe(false);

    const uiSpec = {
      ...spec,
      metadata: { builder: "ui-scenario", scenario: [], route: "dashboard.html" },
    } satisfies Spec;
    const rehearsal = await evaluateContractGate(
      {
        mockupPublicUrl: config.mockups.publicUrl,
        contracts: {
          getBySubject: async () => null,
          getForUiSpec: async () => null,
          validateRun: async () => ({ verdict: "met", violations: [] }),
        },
      },
      uiSpec,
      { ...run, baseUrl: `${config.mockups.publicUrl}/${"f".repeat(64)}/` },
    );
    expect(rehearsal.verdict).toBe("rehearsal");

    const uiContract = contract({
      id: "contract_ui",
      kind: "ui-mockup",
      subject: `mockup:${"b".repeat(64)}`,
      digest: "b".repeat(64),
      artifactRef: "b".repeat(64),
      manifest: {
        name: "ui",
        routes: [{ path: "dashboard.html" }],
        viewports: ["desktop"],
        states: ["empty", "loading", "error"],
        testIds: [],
      },
      usages: [{ specId: "spec_1", route: "dashboard.html" }],
    });
    let requestedRoute = "";
    const shared = await evaluateContractGate(
      {
        mockupPublicUrl: config.mockups.publicUrl,
        contracts: {
          getBySubject: async () => null,
          getForUiSpec: async (_specId, route) => {
            requestedRoute = route;
            return uiContract;
          },
          validateRun: async () => ({ verdict: "met", violations: [] }),
        },
      },
      uiSpec,
      run,
    );
    expect(requestedRoute).toBe("dashboard.html");
    expect(shared.verdict).toBe("met");
    expect(shared.contracts[0]?.id).toBe("contract_ui");
  });
});
