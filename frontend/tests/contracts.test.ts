import { describe, expect, it } from "bun:test";

import {
  apiContractExamples,
  apiContractRows,
  contractArtifactJson,
  contractQueueGroups,
  contractStatusTone,
  contractsForSpec,
  manifestStates,
  schemaExample,
} from "../src/lib/contracts";
import type { Contract } from "../src/lib/contracts-api";

function contract(overrides: Partial<Contract> = {}): Contract {
  return {
    id: "contract_1",
    kind: "api-schema",
    subject: "op:POST /checkout",
    digest: "a".repeat(64),
    artifact: {
      responses: {
        "200": {
          type: "object",
          required: ["orderId"],
          properties: { orderId: {}, total: {} },
        },
      },
    },
    status: "in_review",
    provenance: "authored",
    sourceRunId: null,
    supersedesId: null,
    approvedDigest: null,
    approvedAt: null,
    approvedBy: null,
    createdAt: null,
    createdBy: null,
    manifest: null,
    warnings: [],
    reviewUrl: "",
    mockupUrl: null,
    latestSignoff: null,
    previousRejection: null,
    usages: [],
    ...overrides,
  };
}

describe("contract helpers", () => {
  it("groups contracts awaiting review", () => {
    const groups = contractQueueGroups([
      contract({ id: "a", status: "in_review" }),
      contract({ id: "b", status: "approved" }),
    ]);
    expect(groups.awaitingReview.map((entry) => entry.id)).toEqual(["a"]);
    expect(groups.other.map((entry) => entry.id)).toEqual(["b"]);
  });

  it("selects contracts that belong to a spec", () => {
    const contracts = [
      contract({ id: "ui", subject: "spec:spec_1:index.html" }),
      contract({
        id: "shared-ui",
        subject: `mockup:${"b".repeat(64)}`,
        usages: [{ specId: "spec_1", route: "index.html" }],
      }),
      contract({ id: "api", subject: "op:POST /checkout" }),
      contract({ id: "other-spec", subject: "spec:spec_2:index.html" }),
      contract({ id: "other-op", subject: "op:GET /health" }),
    ];
    expect(
      contractsForSpec(contracts, {
        id: "spec_1",
        metadata: { builder: "api", operation: "post checkout" },
      }).map((entry) => entry.id),
    ).toEqual(["ui", "shared-ui", "api"]);
    expect(
      contractsForSpec(contracts, {
        id: "spec_1",
        metadata: {
          builder: "api",
          test: { type: "api", method: "post", url: "/checkout?x=1" },
        },
      }).map((entry) => entry.id),
    ).toEqual(["ui", "shared-ui", "api"]);
  });

  it("maps status tones and manifest states", () => {
    expect(contractStatusTone("approved")).toBe("success");
    expect(contractStatusTone("stale")).toBe("warning");
    expect(
      manifestStates(
        contract({
          kind: "ui-mockup",
          manifest: {
            name: "cart",
            routes: [{ path: "index.html" }],
            viewports: ["desktop"],
            states: ["default", "empty", "loading", "error"],
            testIds: ["cta"],
          },
        }),
      ),
    ).toContain("error");
  });

  it("renders API operation rows", () => {
    expect(apiContractRows(contract())).toEqual([
      { status: "200", required: ["orderId"], fields: ["orderId", "total"] },
    ]);
  });

  it("renders the contract artifact as pretty JSON", () => {
    const artifact = contract().artifact;
    expect(JSON.parse(contractArtifactJson(contract()))).toEqual(artifact);
    expect(contractArtifactJson(contract())).toContain('\n  "responses"');
  });

  it("generates example values from JSON Schema", () => {
    expect(
      schemaExample({
        type: "object",
        required: ["id", "createdAt"],
        properties: {
          id: { type: "string", format: "uuid" },
          createdAt: { type: "string", format: "date-time" },
          total: { type: "number", minimum: 1 },
          active: { type: "boolean" },
          status: { enum: ["pending", "paid"] },
          tags: { type: "array", items: { type: "string" } },
        },
      }),
    ).toEqual({
      id: "00000000-0000-4000-8000-000000000000",
      createdAt: "2026-01-01T00:00:00.000Z",
      total: 1,
      active: true,
      status: "pending",
      tags: ["string"],
    });
    expect(
      schemaExample({
        oneOf: [
          { type: "object", properties: { coupon: { type: "string" } } },
          { type: "null" },
        ],
      }),
    ).toEqual({ coupon: "string" });
    expect(schemaExample({ type: "object", example: { ok: true } })).toEqual({
      ok: true,
    });
  });

  it("builds request and response examples from an API contract", () => {
    const examples = apiContractExamples(
      contract({
        artifact: {
          operation: "op:POST /checkout",
          request: {
            body: {
              type: "object",
              properties: { cartId: { type: "string" } },
            },
            headers: { "x-tenant": { type: "string" } },
          },
          responses: {
            "200": {
              type: "object",
              properties: { orderId: { type: "string" } },
            },
          },
        },
      }),
    );
    expect(examples).toEqual({
      request: {
        hasBody: true,
        body: { cartId: "string" },
        headers: { "x-tenant": "string" },
      },
      responses: [
        {
          status: "200",
          body: { orderId: "string" },
          headers: {},
        },
      ],
    });
  });
});
