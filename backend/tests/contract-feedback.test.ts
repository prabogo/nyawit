import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Database } from "../src/db/client";
import { createContractService } from "../src/lib/contract-service";
import type { ContractConfig } from "../src/lib/contract-store";

type QueryStep = (values: unknown[]) => unknown[];

function scriptedDatabase(steps: QueryStep[]): Database {
  let cursor = 0;
  const tag = ((first: TemplateStringsArray | string, ...values: unknown[]) => {
    if (typeof first === "string") {
      return `"${first}"`;
    }
    const text = first.join("?");
    if (!/^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(text)) {
      return text;
    }
    const step = steps[cursor++];
    if (!step) {
      throw new Error(`Unexpected query ${cursor}: ${text}`);
    }
    return Promise.resolve(step(values));
  }) as unknown as Database;
  (tag as unknown as {
    begin: (callback: (tx: Database) => Promise<unknown>) => Promise<unknown>;
  }).begin = async (callback) => callback(tag);
  return tag;
}

function contractRow(overrides: Record<string, unknown> = {}) {
  return {
    node_id: "contract_rejected",
    kind: "api-schema",
    subject: "op:POST /checkout",
    schema_version: "nyawit.contract/v1",
    digest: "a".repeat(64),
    artifact_ref: "a".repeat(64),
    artifact: {
      operation: "op:POST /checkout",
      request: {},
      responses: { "200": { type: "object" } },
    },
    status: "rejected",
    provenance: "authored",
    source_run_id: null,
    supersedes_id: null,
    created_by: "agent",
    created_at: "2026-01-01T00:00:00.000Z",
    approved_digest: null,
    approved_at: null,
    approved_by: null,
    ...overrides,
  };
}

function signoffRow(overrides: Record<string, unknown> = {}) {
  return {
    node_id: "signoff_rejected",
    target_type: "contract",
    target_id: "contract_rejected",
    decision: "rejected",
    reviewer_sub: "human-1",
    reviewer_name: "Reviewer",
    reviewer_email: "reviewer@example.com",
    comment: "Add the error state and tighten the response schema.",
    evidence_digest: "a".repeat(64),
    policy_result: { passed: false, checks: [] },
    signature: null,
    key_id: null,
    supersedes_id: null,
    created_at: "2026-01-01T00:05:00.000Z",
    suite_id: null,
    suite_key: null,
    suite_name: null,
    spec_id: null,
    spec_name: null,
    ...overrides,
  };
}

function configFor(dir: string): ContractConfig {
  return {
    mockups: {
      dir,
      publicUrl: "http://localhost:8081",
      frameAncestors: "http://localhost:3000",
      maxBytes: 50 * 1024 * 1024,
    },
    portalPublicUrl: "http://localhost:3000",
  };
}

describe("contract rejection feedback", () => {
  it("returns the latest rejection note on a rejected contract", async () => {
    const service = createContractService({
      db: scriptedDatabase([() => [contractRow()], () => [signoffRow()]]),
      config: configFor("/tmp/nyawit-contract-feedback-get"),
    });

    const contract = await service.get("contract_rejected");
    expect(contract?.status).toBe("rejected");
    expect(contract?.latestSignoff).toEqual({
      id: "signoff_rejected",
      decision: "rejected",
      comment: "Add the error state and tighten the response schema.",
      reviewerSub: "human-1",
      reviewerName: "Reviewer",
      createdAt: "2026-01-01T00:05:00.000Z",
    });
    expect(contract?.previousRejection).toBeNull();
  });

  it("links the next contract to the rejected row and carries its note", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nyawit-contract-feedback-"));
    let newId = "";
    let insertedSupersedes: unknown = null;
    const steps: QueryStep[] = [
      () => [],
      () => [],
      () => [{ node_id: "contract_rejected" }],
      (values) => {
        newId =
          (values.find(
            (value) =>
              typeof value === "string" && /^contract_[0-9a-f-]{36}$/.test(value),
          ) as string | undefined) ?? "";
        insertedSupersedes = values.find((value) => value === "contract_rejected") ?? null;
        return [];
      },
      () => [
        {
          node_id: "audit_1",
          actor_sub: "agent",
          actor_name: "agent",
          action: "contract.create",
          subject_type: "contract",
          subject_id: newId,
          detail: {},
          at: "2026-01-01T00:06:00.000Z",
        },
      ],
      () => [
        contractRow({
          node_id: newId,
          status: "draft",
          supersedes_id: "contract_rejected",
        }),
      ],
      () => [signoffRow({ target_id: "contract_rejected" })],
    ];
    try {
      const service = createContractService({
        db: scriptedDatabase(steps),
        config: configFor(dir),
      });
      const [created] = await service.create(
        {
          kind: "api-schema",
          subject: "op:POST /checkout",
          provenance: "authored",
          artifact: {
            operation: "POST /checkout",
            request: { body: { type: "object" } },
            responses: { "200": { type: "object" } },
          },
        },
        "agent",
      );
      expect(insertedSupersedes).toBe("contract_rejected");
      expect(created?.supersedesId).toBe("contract_rejected");
      expect(created?.latestSignoff).toBeNull();
      expect(created?.previousRejection).toMatchObject({
        id: "signoff_rejected",
        decision: "rejected",
        comment: "Add the error state and tighten the response schema.",
        reviewerName: "Reviewer",
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
