import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { createDatabase, migrate, type Database } from "../src/db/client";
import { listAuditEvents } from "../src/lib/audit-store";
import type { EvidenceService } from "../src/lib/evidence";
import { createSecretService } from "../src/lib/secret-env";
import type { PolicyCheck, PolicyResult } from "../src/lib/signoff-model";
import { SignoffError, createSignoffService } from "../src/lib/signoff-service";
import {
  getSignoff,
  insertSignoff,
  latestSignoff,
  listSignoffs,
  type SignoffInsert,
} from "../src/lib/signoff-store";
import { createSuiteStore, type SuiteStore } from "../src/lib/suite-store";
import type { AuthenticatedUser } from "../src/types";
import type { Run } from "../src/lib/suite-model";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

function fakeDatabase(rows: unknown[]): Database {
  const tag = ((
    first: unknown,
  ): string | Promise<unknown[]> => {
    if (typeof first === "string") {
      return first;
    }
    return Promise.resolve(rows);
  }) as unknown as Database;
  return tag;
}

async function rejectedValue(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected promise to reject");
}

function makeEvidence(overrides: Partial<EvidenceService> = {}): EvidenceService {
  return {
    enabled: true,
    keyId: "test-key",
    algorithm: "ed25519",
    signDigest(digest) {
      return {
        signature: `sig:${digest}`,
        keyId: "test-key",
        algorithm: "ed25519",
      };
    },
    verifyDigest(digest, signature, keyId) {
      return (
        signature === `sig:${digest}` &&
        (keyId === null || keyId === "test-key")
      );
    },
    publicKeyPem() {
      return null;
    },
    ...overrides,
  };
}

describe.skipIf(!TEST_DATABASE_URL)("signoff store and service coverage", () => {
  let db: Database;
  let store: SuiteStore;
  let seq = 0;

  const fullUser: AuthenticatedUser = {
    subject: "sub-1",
    username: "jdoe",
    name: "Jane Doe",
    email: "jane@example.com",
    groups: ["portal"],
    claims: {},
  };

  function suffix(prefix: string): string {
    seq += 1;
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}-${seq}`;
  }

  async function createRun(options: {
    status?: Run["status"];
    withScreenshots?: boolean;
  } = {}): Promise<{ run: Run; suiteId: string; specId: string }> {
    const tag = suffix("signoff");
    const suite = await store.createSuite(
      {
        key: tag,
        name: `Suite ${tag}`,
        baseUrl: "https://demo.example.com",
        env: { tenant_id: "t1" },
        browser: "chromium",
        specPattern: "e2e/**/*.spec.ts",
        description: null,
        metadata: {},
      },
      "tester",
    );
    const spec = await store.createSpec(
      {
        suiteId: suite.id,
        path: `e2e/${tag}.spec.ts`,
        name: `Spec ${tag}`,
        description: null,
        content: `test("${tag}", () => {})`,
        env: {},
        metadata: {},
      },
      "tester",
    );
    const target = await store.getRunTarget(spec.id);
    if (!target) throw new Error("missing run target");
    const run = await store.recordRun({
      target,
      environment: "staging",
      triggeredBy: "tester",
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      result: {
        status: options.status ?? "passed",
        exitCode: options.status === "failed" ? 1 : 0,
        durationMs: 12,
        browser: "chromium",
        baseUrl: "https://demo.example.com",
        env: {},
        error: null,
        output: null,
        metadata: {},
        tests: [
          {
            title: "checks",
            fullTitle: "Suite › checks",
            state: options.status === "failed" ? "failed" : "passed",
            durationMs: 10,
            errorMessage: null,
            errorStack: null,
            requests: [],
          },
        ],
        ...(options.withScreenshots
          ? {
              screenshots: [
                {
                  phase: "step" as const,
                  command: null,
                  titlePath: ["Suite", "checks"],
                  contentType: "image/png",
                  width: 10,
                  height: 10,
                  byteSize: 3,
                  dataBase64: "c2hvdA==",
                  capturedAt: "2026-01-01T00:00:00.000Z",
                },
              ],
            }
          : {}),
      },
    });
    return { run, suiteId: suite.id, specId: spec.id };
  }

  function signoffInput(overrides: Partial<SignoffInsert> = {}): SignoffInsert {
    return {
      targetType: "run",
      targetId: suffix("target"),
      decision: "approved",
      reviewerSub: "sub-1",
      reviewerName: "Jane Doe",
      reviewerEmail: "jane@example.com",
      comment: "ok",
      evidenceDigest: "digest-1",
      policyResult: { passed: true, checks: [] },
      signature: "signature-1",
      keyId: "key-1",
      supersedesId: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      ...overrides,
    };
  }

  beforeAll(async () => {
    db = createDatabase({
      url: TEST_DATABASE_URL!,
      maxConnections: 4,
      connectionTimeoutSeconds: 10,
    });
    await migrate(db);
    const secrets = createSecretService({
      provider: "local",
      keyId: "coverage",
      masterKey: "11".repeat(32),
    });
    store = createSuiteStore(db, { secrets });
  });

  afterAll(async () => {
    await db.close({ timeout: 5 });
  });

  describe("signoff store", () => {
    it("inserts, reads, lists and finds latest signoffs", async () => {
      const { run } = await createRun();
      const input = signoffInput({
        targetId: run.id,
        evidenceDigest: run.evidenceDigest!,
        createdAt: "2026-01-01T00:00:01.000Z",
      });

      const inserted = await insertSignoff(db, input);
      expect(inserted.id.startsWith("signoff_")).toBe(true);
      expect(inserted.targetType).toBe("run");
      expect(inserted.targetId).toBe(run.id);
      expect(inserted.decision).toBe("approved");
      expect(inserted.reviewerSub).toBe("sub-1");
      expect(inserted.reviewerName).toBe("Jane Doe");
      expect(inserted.reviewerEmail).toBe("jane@example.com");
      expect(inserted.comment).toBe("ok");
      expect(inserted.evidenceDigest).toBe(run.evidenceDigest!);
      expect(inserted.policyResult).toEqual({ passed: true, checks: [] });
      expect(inserted.signature).toBe("signature-1");
      expect(inserted.keyId).toBe("key-1");
      expect(inserted.supersedesId).toBeNull();
      expect(inserted.createdAt).toBe("2026-01-01T00:00:01.000Z");
      expect(inserted.suiteId).toBeNull();
      expect(inserted.specId).toBeNull();

      const loaded = await getSignoff(db, inserted.id);
      expect(loaded).not.toBeNull();
      expect(loaded?.suiteId).toBe(run.suiteId);
      expect(loaded?.suiteKey).toBe(run.suiteKey);
      expect(loaded?.suiteName).toContain("Suite ");
      expect(loaded?.specId).toBe(run.specId);
      expect(loaded?.specName).toBe(run.specName);
      expect(await getSignoff(db, "missing-signoff")).toBeNull();

      const second = await insertSignoff(
        db,
        signoffInput({
          targetId: run.id,
          decision: "rejected",
          evidenceDigest: run.evidenceDigest!,
          createdAt: "2026-01-01T00:00:02.000Z",
        }),
      );
      const latest = await latestSignoff(db, "run", run.id);
      expect(latest?.id).toBe(second.id);
      expect(latest?.decision).toBe("rejected");
      expect(await latestSignoff(db, "run", suffix("missing"))).toBeNull();

      const flowTarget = suffix("flow");
      const flow = await insertSignoff(
        db,
        signoffInput({
          targetType: "flow_run",
          targetId: flowTarget,
          decision: "needs_work",
        }),
      );
      expect(flow.targetType).toBe("flow_run");
      expect((await latestSignoff(db, "flow_run", flowTarget))?.id).toBe(flow.id);

      const byRun = await listSignoffs(db, {
        targetType: "run",
        targetId: run.id,
        decision: "approved",
        limit: 10,
      });
      expect(byRun.map((entry) => entry.id)).toEqual([inserted.id]);

      const byFlow = await listSignoffs(db, {
        targetType: "flow_run",
        targetId: flowTarget,
        decision: "needs_work",
      });
      expect(byFlow.map((entry) => entry.id)).toEqual([flow.id]);

      const allForRun = await listSignoffs(db, { targetId: run.id });
      expect(allForRun).toHaveLength(2);

      const limited = await listSignoffs(db, {
        targetId: run.id,
        limit: 1.9,
      });
      expect(limited).toHaveLength(1);

      const fallbackLimit = await listSignoffs(db, {
        targetType: "  ",
        targetId: " ",
        decision: "  ",
        limit: 0,
      });
      expect(fallbackLimit.length).toBeGreaterThanOrEqual(3);

      await insertSignoff(
        db,
        signoffInput({
          targetId: flowTarget,
          targetType: "flow_run",
          decision: "approved",
          createdAt: "2026-01-03T00:00:00.000Z",
        }),
      );
      const floored = await listSignoffs(db, {
        targetType: "flow_run",
        targetId: flowTarget,
        limit: 2.8,
      });
      expect(floored).toHaveLength(2);
    });

    it("decodes stored rows defensively", async () => {
      const result: PolicyResult = { passed: true, checks: [] };
      const rowBase = {
        node_id: "signoff_row",
        run_test_id: null,
        target_type: "flow_run",
        target_id: "flow-1",
        decision: "bogus",
        reviewer_sub: null,
        reviewer_name: null,
        reviewer_email: null,
        comment: null,
        evidence_digest: "digest",
        policy_result: null,
        signature: null,
        key_id: null,
        supersedes_id: null,
        created_at: "2026-01-02T03:04:05.000Z",
        suite_id: null,
        suite_key: null,
        suite_name: null,
        spec_id: null,
        spec_name: null,
      };
      const rows = [
        rowBase,
        {
          ...rowBase,
          node_id: "signoff_json_string",
          target_type: "run",
          decision: "approved",
          policy_result: JSON.stringify(result),
          created_at: new Date("2026-01-02T03:04:05.000Z"),
          suite_id: "suite-1",
          suite_key: "demo",
          suite_name: "Demo",
          spec_id: "spec-1",
          spec_name: "Spec",
        },
        {
          ...rowBase,
          node_id: "signoff_bad_json",
          target_type: "run",
          decision: "not-a-decision",
          policy_result: "{broken",
          created_at: null,
        },
        {
          ...rowBase,
          node_id: "signoff_object",
          target_type: "run",
          decision: "rejected",
          policy_result: result,
          created_at: "2026-01-02T03:04:05.000Z",
        },
      ];

      const decoded = await listSignoffs(fakeDatabase(rows));
      expect(decoded).toHaveLength(4);
      expect(decoded[0]).toMatchObject({
        id: "signoff_row",
        targetType: "flow_run",
        decision: "needs_work",
        policyResult: { passed: false, checks: [] },
        createdAt: "2026-01-02T03:04:05.000Z",
        suiteId: null,
      });
      expect(decoded[1]).toMatchObject({
        id: "signoff_json_string",
        targetType: "run",
        decision: "approved",
        policyResult: result,
        createdAt: "2026-01-02T03:04:05.000Z",
        suiteId: "suite-1",
        suiteKey: "demo",
        suiteName: "Demo",
        specId: "spec-1",
        specName: "Spec",
      });
      expect(decoded[2]).toMatchObject({
        id: "signoff_bad_json",
        targetType: "run",
        decision: "needs_work",
        policyResult: { passed: false, checks: [] },
        createdAt: "",
      });
      expect(decoded[3]).toMatchObject({
        id: "signoff_object",
        targetType: "run",
        decision: "rejected",
        policyResult: result,
      });
    });
  });

  describe("signoff service", () => {
    it("creates run signoffs, records audit events and exposes reads", async () => {
      const { run } = await createRun();
      await store.attestEvidence(run.id, { signature: "run-sig", keyId: "key-1" });
      const evidence = makeEvidence();
      const service = createSignoffService(db, evidence);

      const signoff = await service.createForRun(run.id, fullUser, {
        decision: "approved",
        comment: "looks good",
      });

      expect(signoff.targetType).toBe("run");
      expect(signoff.targetId).toBe(run.id);
      expect(signoff.decision).toBe("approved");
      expect(signoff.reviewerSub).toBe("sub-1");
      expect(signoff.reviewerName).toBe("Jane Doe");
      expect(signoff.reviewerEmail).toBe("jane@example.com");
      expect(signoff.comment).toBe("looks good");
      expect(signoff.evidenceDigest).toBe(run.evidenceDigest!);
      expect(signoff.policyResult.passed).toBe(true);
      expect(signoff.policyResult.checks.find((check) => check.id === "signed")).toMatchObject({
        ok: true,
        detail: "Key key-1.",
      });
      expect(signoff.signature).toBeTruthy();
      expect(signoff.keyId).toBe("test-key");
      expect(signoff.supersedesId).toBeNull();
      expect(service.verify(signoff)).toBe(true);
      expect(service.verify({ ...signoff, decision: "rejected" })).toBe(false);
      expect(service.verify({ ...signoff, signature: null })).toBe(false);

      const events = await listAuditEvents(db, {
        subjectType: "run",
        subjectId: run.id,
      });
      expect(events[0]?.action).toBe("signoff.create");
      expect(events[0]?.actorSub).toBe("sub-1");
      expect(events[0]?.actorName).toBe("Jane Doe");
      expect(events[0]?.detail.signoffId).toBe(signoff.id);

      const fetched = await service.get(signoff.id);
      expect(fetched?.id).toBe(signoff.id);
      expect(fetched?.suiteId).toBe(run.suiteId);
      expect(await service.get("missing-signoff")).toBeNull();

      const listed = await service.list({ targetType: "run", targetId: run.id });
      expect(listed.map((entry) => entry.id)).toEqual([signoff.id]);
      expect(await service.latestForRun(run.id)).toMatchObject({ id: signoff.id });
      expect(await service.latestForRun(suffix("missing"))).toBeNull();
      expect(await store.runHasSignoff(run.id)).toBe(true);

      const rejected = await service.createForRun(
        (await createRun()).run.id,
        fullUser,
        { decision: "rejected" },
      );
      expect(rejected.decision).toBe("rejected");
      expect(service.verify(rejected)).toBe(true);
    });

    it("falls back reviewer fields and unsigned evidence", async () => {
      const evidence = makeEvidence({
        enabled: false,
        signDigest: () => null,
      });
      const service = createSignoffService(db, evidence);
      const usernameOnly = {
        subject: undefined,
        username: "jdoe",
        email: undefined,
        groups: [],
        claims: {},
      } as unknown as AuthenticatedUser;
      const runOne = (await createRun()).run;
      const unsigned = await service.createForRun(runOne.id, usernameOnly, {
        decision: "approved",
      });
      expect(unsigned.reviewerSub).toBeNull();
      expect(unsigned.reviewerName).toBe("jdoe");
      expect(unsigned.reviewerEmail).toBeNull();
      expect(unsigned.comment).toBeNull();
      expect(unsigned.signature).toBeNull();
      expect(unsigned.keyId).toBeNull();
      expect(unsigned.policyResult.checks.find((check) => check.id === "signed")).toBeUndefined();

      const anonymous = {
        subject: "sub-anon",
        groups: [],
        claims: {},
      } as AuthenticatedUser;
      const runTwo = (await createRun()).run;
      const anon = await service.createForRun(runTwo.id, anonymous, {
        decision: "needs_work",
        comment: "not yet",
      });
      expect(anon.reviewerName).toBeNull();
      expect(anon.reviewerEmail).toBeNull();
      expect(anon.comment).toBe("not yet");
      expect(anon.policyResult.checks.find((check) => check.id === "signed")).toBeUndefined();
    });

    it("handles a signer without a key id", async () => {
      const evidence = makeEvidence({
        signDigest: () => ({
          signature: "signed-no-key",
          keyId: null as unknown as string,
          algorithm: "ed25519",
        }),
      });
      const service = createSignoffService(db, evidence);
      const { run } = await createRun();
      const signoff = await service.createForRun(run.id, fullUser, {
        decision: "approved",
      });
      expect(signoff.signature).toBe("signed-no-key");
      expect(signoff.keyId).toBeNull();
    });

    it("rejects missing runs, invalid payloads and duplicate signoffs", async () => {
      const service = createSignoffService(db, makeEvidence());

      const missingError = await rejectedValue(
        service.createForRun("missing-run", fullUser, { decision: "approved" }),
      );
      expect(missingError).toMatchObject({
        name: "SignoffError",
        status: 404,
        message: "Run does not exist",
      });

      const failed = (await createRun({ status: "failed" })).run;
      const invalidError = await rejectedValue(
        service.createForRun(failed.id, fullUser, { decision: "approved" }),
      );
      expect(invalidError).toMatchObject({
        status: 422,
        message: "A failed run needs an explicit override to approve.",
      });

      const { run } = await createRun();
      await service.createForRun(run.id, fullUser, { decision: "approved" });
      const duplicateError = await rejectedValue(
        service.createForRun(run.id, fullUser, { decision: "rejected" }),
      );
      expect(duplicateError).toMatchObject({
        status: 409,
        message: "This run is already signed off (approved). Supersede that sign-off instead.",
      });
      expect(service.verify({ ...(await service.latestForRun(run.id))!, signature: null })).toBe(
        false,
      );
    });

    it("supersedes the latest run signoff and rejects other targets", async () => {
      const service = createSignoffService(db, makeEvidence());
      const { run } = await createRun();

      const missingSignoff = await rejectedValue(
        service.supersede("missing-signoff", fullUser, { decision: "approved" }),
      );
      expect(missingSignoff).toMatchObject({
        status: 404,
        message: "Sign-off does not exist",
      });

      const flow = await insertSignoff(
        db,
        signoffInput({ targetType: "flow_run", targetId: suffix("flow") }),
      );
      const flowError = await rejectedValue(
        service.supersede(flow.id, fullUser, { decision: "approved" }),
      );
      expect(flowError).toMatchObject({
        status: 422,
        message: "Only run sign-offs can be superseded here",
      });

      const first = await service.createForRun(run.id, fullUser, {
        decision: "needs_work",
        comment: "first pass",
      });
      const second = await service.supersede(first.id, fullUser, {
        decision: "approved",
        comment: "fixed",
      });
      expect(second.supersedesId).toBe(first.id);
      expect(second.targetId).toBe(run.id);
      expect(second.decision).toBe("approved");
      expect(await service.latestForRun(run.id)).toMatchObject({ id: second.id });

      const events = await listAuditEvents(db, {
        subjectType: "run",
        subjectId: run.id,
      });
      expect(events.some((event) => event.action === "signoff.supersede")).toBe(true);
      const supersedeEvent = events.find((event) => event.action === "signoff.supersede");
      expect(supersedeEvent?.detail.supersedesId).toBe(first.id);
    });

    it("enforces and records the cycle gate", async () => {
      const { run } = await createRun();
      const failedCheck: PolicyCheck = {
        id: "test_cycle",
        label: "Cycle complete",
        ok: false,
        detail: "Test cycle is incomplete.",
      };
      const enforcing = createSignoffService(db, makeEvidence(), {
        requireCycle: true,
        cycleGate: async (candidate) => {
          expect(candidate.id).toBe(run.id);
          return failedCheck;
        },
      });
      const cycleError = await rejectedValue(
        enforcing.createForRun(run.id, fullUser, { decision: "approved" }),
      );
      expect(cycleError).toMatchObject({
        name: "SignoffError",
        status: 422,
        message: "Test cycle is incomplete.",
      });

      const advisory = createSignoffService(db, makeEvidence(), {
        requireCycle: false,
        cycleGate: async () => failedCheck,
      });
      const advisorySignoff = await advisory.createForRun(run.id, fullUser, {
        decision: "needs_work",
      });
      expect(advisorySignoff.policyResult.passed).toBe(false);
      expect(advisorySignoff.policyResult.checks.at(-1)).toEqual(failedCheck);

      const passingGate = createSignoffService(db, makeEvidence(), {
        requireCycle: true,
        cycleGate: async () => ({ ...failedCheck, ok: true }),
      });
      const passingRun = (await createRun()).run;
      await store.attestEvidence(passingRun.id, {
        signature: "run-sig",
        keyId: "key-1",
      });
      const approving = await passingGate.createForRun(
        passingRun.id,
        fullUser,
        { decision: "approved" },
      );
      expect(approving.policyResult.passed).toBe(true);

      const noGateResult = createSignoffService(db, makeEvidence(), {
        requireCycle: true,
        cycleGate: async () => null,
      });
      const noGate = await noGateResult.createForRun(
        (await createRun()).run.id,
        fullUser,
        { decision: "approved" },
      );
      expect(noGate.policyResult.checks.some((check) => check.id === "test_cycle")).toBe(
        false,
      );
      expect(noGate).toBeDefined();
      expect(new SignoffError(400, "bad").message).toBe("bad");
    });
  });
});
