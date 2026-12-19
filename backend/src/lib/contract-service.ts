import type { Database } from "../db/client";
import type { ContractConfig } from "./contract-store";
import {
  approveContractRow,
  getApprovedContract,
  getContractByDigest,
  getContractById,
  insertContract,
  insertContractEvaluation,
  listContractEvaluations,
  listContracts,
  listContractShots,
  listSubjectHistory,
  markSubjectStale,
  previousContract,
  setContractStatus,
} from "./contract-store";
import {
  inspectMockupZip,
  writeMockupBundle,
  ContractIngestError,
} from "./contract-ingest";
import {
  artifactDigest,
  normalizeApiArtifact,
  normalizeGraphqlArtifact,
} from "./contract-artifact";
import {
  mockupDigestFromBaseUrl,
  operationSubject,
  parseOperationSubject,
  routeForSpec,
  selectorsForScenario,
  uiSubject,
  type Contract,
  type ContractArtifact,
  type ContractDiff,
  type ContractKind,
  type ContractShot,
  type ContractProvenance,
  type ContractVerdict,
  type ContractViolation,
  type DesignManifest,
} from "./contract-model";
import { diffContractArtifacts } from "./contract-diff";
import {
  parseDesignManifest,
  type ApproveContractPayload,
  type CreateContractPayload,
} from "./contract-validation";
import { validateApiContract, validateGraphqlContract } from "./contract-validator";
import { recordAuditEvent } from "./audit-store";
import { canonicalJson } from "./evidence";
import { putObject } from "./object-store";
import { insertSignoff } from "./signoff-store";
import type { PolicyCheck, PolicyResult } from "./signoff-model";
import type { SuiteStoreApi } from "./suite-store";
import type { Run } from "./suite-model";
import type { AuthenticatedUser } from "../types";

export class ContractError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ContractError";
  }
}

export type ContractServiceOptions = {
  db: Database;
  config: ContractConfig;
  suiteStore?: SuiteStoreApi;
  evidence?: { signDigest(digest: string): { signature: string; keyId: string | null } | null } | null;
};

export type ContractService = {
  create(input: CreateContractPayload, actor: string | null): Promise<Contract[]>;
  get(id: string): Promise<Contract | null>;
  getBySubject(subject: string, kind: ContractKind): Promise<Contract | null>;
  list(filters?: { kind?: string | null; status?: string | null; subject?: string | null; limit?: number | null }): Promise<Contract[]>;
  history(subject: string, kind: ContractKind): Promise<Contract[]>;
  requestReview(id: string, actor: string | null): Promise<Contract>;
  approve(id: string, user: AuthenticatedUser, payload: ApproveContractPayload): Promise<Contract>;
  reject(id: string, user: AuthenticatedUser, comment: string): Promise<Contract>;
  diff(id: string, againstId?: string | null): Promise<ContractDiff>;
  listShots(id: string): Promise<ContractShot[]>;
  validateRun(contract: Contract, run: Run): Promise<{ verdict: ContractVerdict; violations: ContractViolation[] }>;
  validateRetroactive(id: string, limit?: number, runIds?: readonly string[]): Promise<{
    contract: Contract;
    results: { runId: string; verdict: ContractVerdict; violations: ContractViolation[] }[];
  }>;
  approveForGate(contract: Contract): Promise<boolean>;
};

function decodeBase64(value: string): Uint8Array {
  try {
    return new Uint8Array(Buffer.from(value, "base64"));
  } catch {
    throw new ContractError(422, "Artifact data must be base64");
  }
}

function errorFrom(error: unknown): ContractError {
  if (error instanceof ContractError) return error;
  if (error instanceof ContractIngestError) return new ContractError(error.status, error.message);
  if (error instanceof Error) return new ContractError(422, error.message);
  return new ContractError(422, String(error));
}

function policy(checks: PolicyCheck[], extra: Record<string, unknown> = {}): PolicyResult & Record<string, unknown> {
  return { passed: checks.every((check) => check.ok), checks, ...extra };
}

export function createContractService(options: ContractServiceOptions): ContractService {
  const { db, config, suiteStore } = options;

  async function requireContract(id: string): Promise<Contract> {
    const contract = await getContractById(db, id, config);
    if (!contract) {
      throw new ContractError(404, "Contract does not exist");
    }
    return contract;
  }

  async function createOne(
    input: {
      kind: ContractKind;
      subject: string;
      digest: string;
      artifactRef: string;
      artifact: ContractArtifact | Record<string, unknown>;
      provenance: ContractProvenance;
      sourceRunId: string | null;
      createdBy: string | null;
    },
  ): Promise<Contract> {
    const existingApproved = await getContractByDigest(
      db,
      input.subject,
      input.kind,
      input.digest,
      config,
    );
    if (existingApproved?.status === "approved") {
      return existingApproved;
    }
    const staleId = await db.begin(async (tx) => {
      const stale = await markSubjectStale(tx, input.subject, input.kind);
      return stale;
    });
    const id = await insertContract(db, {
      ...input,
      supersedesId: staleId,
    });
    await recordAuditEvent(db, {
      actorSub: input.createdBy,
      actorName: input.createdBy,
      action: "contract.create",
      subjectType: "contract",
      subjectId: id,
      detail: {
        kind: input.kind,
        subject: input.subject,
        digest: input.digest,
        provenance: input.provenance,
        sourceRunId: input.sourceRunId,
        staleId,
      },
    });
    return (await getContractById(db, id, config))!;
  }

  return {
    async create(input, actor) {
      try {
        if (input.kind === "ui-mockup") {
          const specId = input.specId ?? "";
          const spec = specId && suiteStore ? await suiteStore.getSpec(specId) : null;
          const route = input.route ?? (spec ? routeForSpec(spec.metadata) : "index.html");
          const subject = input.subject ?? uiSubject(specId, route);
          const zip = decodeBase64(input.artifactBase64 ?? "");
          if (zip.byteLength > config.mockups.maxBytes) {
            throw new ContractError(413, "The mockup archive exceeds the size limit");
          }
          const inspected = inspectMockupZip(zip);
          let manifest: DesignManifest;
          try {
            manifest = parseDesignManifest(inspected.manifestRaw);
          } catch (error) {
            throw new ContractError(
              422,
              error instanceof Error ? error.message : "The mockup manifest is invalid",
            );
          }
          if (!manifest.routes.some((entry) => entry.path === route)) {
            throw new ContractError(422, `The manifest does not declare the route ${route}`);
          }
          if (spec) {
            const selectors = selectorsForScenario(spec.metadata);
            const declared = new Set(manifest.testIds);
            const missing = selectors.filter((selector) => !declared.has(selector));
            if (missing.length > 0) {
              throw new ContractError(
                422,
                `The manifest is missing test ids used by the spec: ${missing.join(", ")}`,
              );
            }
          }
          await writeMockupBundle(config.mockups.dir, inspected.digest, inspected.entries);
          const contract = await createOne({
            kind: "ui-mockup",
            subject,
            digest: inspected.digest,
            artifactRef: inspected.digest,
            artifact: { ...manifest, warnings: inspected.warnings },
            provenance: input.provenance,
            sourceRunId: input.sourceRunId ?? null,
            createdBy: actor,
          });
          return [contract];
        }

        if (input.kind === "api-schema") {
          const pairs = normalizeApiArtifact(input.artifact);
          const created: Contract[] = [];
          for (const pair of pairs) {
            const parsed = parseOperationSubject(pair.operation);
            const pairSubject = parsed
              ? operationSubject(parsed.method, parsed.path)
              : pair.operation;
            let subject = pairSubject;
            if (input.subject) {
              const raw = input.subject.trim();
              const parsedInput = parseOperationSubject(
                raw.startsWith("op:") ? raw : `op:${raw}`,
              );
              subject = parsedInput
                ? operationSubject(parsedInput.method, parsedInput.path)
                : pairSubject;
            }
            const normalized = { ...pair, operation: pairSubject };
            const digest = artifactDigest(normalized);
            const stored = await putObject(
              { dir: config.mockups.dir },
              new TextEncoder().encode(canonicalJson(normalized)),
            );
            const contract = await createOne({
              kind: "api-schema",
              subject,
              digest,
              artifactRef: stored.storagePath,
              artifact: normalized,
              provenance: input.provenance,
              sourceRunId: input.sourceRunId ?? null,
              createdBy: actor,
            });
            created.push(contract);
          }
          return created;
        }

        const artifact = normalizeGraphqlArtifact(input.artifact);
        const digest = artifactDigest(artifact);
        const stored = await putObject(
          { dir: config.mockups.dir },
          new TextEncoder().encode(canonicalJson(artifact)),
        );
        const subject = input.subject?.trim() || "op:graphql";
        const contract = await createOne({
          kind: "graphql-schema",
          subject,
          digest,
          artifactRef: stored.storagePath,
          artifact,
          provenance: input.provenance,
          sourceRunId: input.sourceRunId ?? null,
          createdBy: actor,
        });
        return [contract];
      } catch (error) {
        throw errorFrom(error);
      }
    },

    get(id) {
      return getContractById(db, id, config);
    },

    async getBySubject(subject, kind) {
      const history = await listSubjectHistory(db, config, subject, kind);
      return history[0] ?? null;
    },

    list(filters = {}) {
      return listContracts(db, config, filters);
    },

    history(subject, kind) {
      return listSubjectHistory(db, config, subject, kind);
    },

    async requestReview(id, actor) {
      const contract = await requireContract(id);
      if (contract.status !== "draft" && contract.status !== "rejected") {
        throw new ContractError(409, `Contract is ${contract.status} and cannot enter review`);
      }
      await setContractStatus(db, id, "in_review");
      await recordAuditEvent(db, {
        actorSub: actor,
        actorName: actor,
        action: "contract.request_review",
        subjectType: "contract",
        subjectId: id,
        detail: { digest: contract.digest },
      });
      return (await requireContract(id));
    },

    async approve(id, user, payload) {
      const contract = await requireContract(id);
      if (contract.status !== "in_review") {
        throw new ContractError(409, `Contract is ${contract.status}; request review before approving`);
      }
      if (contract.provenance === "derived" && !payload.promoteDerived) {
        throw new ContractError(
          422,
          "A derived contract needs an explicit promotion acknowledgement before approval",
        );
      }
      if (contract.kind === "ui-mockup") {
        const manifest = contract.manifest;
        const reviewed = new Set((payload.reviewedStates ?? []).map((state) => state.toLowerCase()));
        const missing = (manifest?.states ?? []).filter((state) => !reviewed.has(state.toLowerCase()));
        if (missing.length > 0) {
          throw new ContractError(422, `Tick every declared state before approving: ${missing.join(", ")}`);
        }
      }
      const previous = await previousContract(db, config, contract.subject, contract.kind, contract.id);
      const diff = diffContractArtifacts(previous, contract);
      if (diff.status === "breaking" && !payload.comment) {
        throw new ContractError(422, "A breaking contract change needs a recorded reason in comment");
      }
      const checks: PolicyCheck[] = [
        {
          id: "contract_digest",
          label: "Contract digest is pinned",
          ok: Boolean(contract.digest),
          detail: `Digest ${contract.digest.slice(0, 16)}…`,
        },
        {
          id: "contract_provenance",
          label: "Contract provenance is authored",
          ok: contract.provenance === "authored" || contract.provenance === "imported" || Boolean(payload.promoteDerived),
          detail:
            contract.provenance === "derived"
              ? "Promoted from derived during approval."
              : `Provenance is ${contract.provenance}.`,
        },
      ];
      if (contract.kind === "ui-mockup") {
        checks.push({
          id: "contract_states",
          label: "Declared states reviewed",
          ok: true,
          detail: (contract.manifest?.states ?? []).join(", "),
        });
      }
      if (contract.provenance === "derived" && payload.promoteDerived) {
        checks.push({
          id: "contract_promotion",
          label: "Derived schema promoted to authored",
          ok: true,
          detail: contract.sourceRunId ? `Source run ${contract.sourceRunId}.` : "Source run not recorded.",
        });
      }
      if (diff.status === "breaking") {
        checks.push({
          id: "contract_breaking_change",
          label: "Breaking change reason recorded",
          ok: true,
          detail: payload.comment ?? "",
        });
      }
      const policyResult = policy(checks, {
        reviewTrace: payload.reviewTrace ?? null,
        promotionSourceRunId: contract.provenance === "derived" ? contract.sourceRunId : null,
        diffStatus: diff.status,
      });
      const signed = options.evidence?.signDigest(contract.digest) ?? null;
      const actor = user.subject;
      const now = new Date().toISOString();
      await db.begin(async (tx) => {
        const other = await getApprovedContract(tx, contract.subject, contract.kind, config);
        if (other && other.id !== contract.id) {
          await setContractStatus(tx, other.id, "stale");
        }
        await approveContractRow(tx, {
          id: contract.id,
          digest: contract.digest,
          approvedBy: actor,
          ...(contract.provenance === "derived" && payload.promoteDerived
            ? { provenance: "authored" as const }
            : {}),
        });
        await insertSignoff(tx, {
          targetType: "contract",
          targetId: contract.id,
          decision: "approved",
          reviewerSub: actor,
          reviewerName: user.name ?? user.username ?? null,
          reviewerEmail: user.email ?? null,
          comment: payload.comment ?? null,
          evidenceDigest: contract.digest,
          policyResult,
          signature: signed?.signature ?? null,
          keyId: signed?.keyId ?? null,
          supersedesId: null,
          createdAt: now,
        });
      });
      await recordAuditEvent(db, {
        actorSub: actor,
        actorName: user.name ?? user.username ?? null,
        action: "contract.approve",
        subjectType: "contract",
        subjectId: contract.id,
        detail: {
          digest: contract.digest,
          provenance: contract.provenance,
          promotesDerived: Boolean(payload.promoteDerived && contract.provenance === "derived"),
          sourceRunId: contract.sourceRunId,
          comment: payload.comment ?? null,
          reviewTrace: payload.reviewTrace ?? null,
          diffStatus: diff.status,
        },
      });
      return requireContract(contract.id);
    },

    async reject(id, user, comment) {
      const contract = await requireContract(id);
      if (contract.status !== "in_review") {
        throw new ContractError(409, `Contract is ${contract.status}; only an in-review contract can be rejected`);
      }
      const actor = user.subject;
      await db.begin(async (tx) => {
        await setContractStatus(tx, id, "rejected");
        await insertSignoff(tx, {
          targetType: "contract",
          targetId: id,
          decision: "rejected",
          reviewerSub: actor,
          reviewerName: user.name ?? user.username ?? null,
          reviewerEmail: user.email ?? null,
          comment,
          evidenceDigest: contract.digest,
          policyResult: { passed: false, checks: [] },
          signature: null,
          keyId: null,
          supersedesId: null,
          createdAt: new Date().toISOString(),
        });
      });
      await recordAuditEvent(db, {
        actorSub: actor,
        actorName: user.name ?? user.username ?? null,
        action: "contract.reject",
        subjectType: "contract",
        subjectId: id,
        detail: { digest: contract.digest, comment },
      });
      return requireContract(id);
    },

    async diff(id, againstId) {
      const contract = await requireContract(id);
      const previous = againstId
        ? await requireContract(againstId)
        : await previousContract(db, config, contract.subject, contract.kind, contract.id);
      return diffContractArtifacts(previous, contract);
    },

    async listShots(id) {
      await requireContract(id);
      return listContractShots(db, id);
    },

    async validateRun(contract, run) {
      if (contract.kind === "ui-mockup") {
        const digest = mockupDigestFromBaseUrl(run.baseUrl);
        if (digest && config.mockups.publicUrl && run.baseUrl?.startsWith(config.mockups.publicUrl)) {
          return { verdict: "rehearsal", violations: [] };
        }
        return { verdict: "met", violations: [] };
      }
      const calls = run.tests.flatMap((test) => test.requests ?? []);
      const result =
        contract.kind === "api-schema"
          ? validateApiContract(contract, calls)
          : validateGraphqlContract(contract, calls);
      return { verdict: result.verdict, violations: result.violations };
    },

    async validateRetroactive(id, limit = 20, runIds) {
      const contract = await requireContract(id);
      if (!suiteStore) {
        throw new ContractError(500, "Contract validation needs a suite store");
      }
      const ids = runIds && runIds.length > 0
        ? [...runIds]
        : (await suiteStore.listRuns({ limit })).map((run) => run.id);
      const results: { runId: string; verdict: ContractVerdict; violations: ContractViolation[] }[] = [];
      for (const runId of ids) {
        const run = await suiteStore.getRun(runId);
        if (!run) continue;
        const result = await this.validateRun(contract, run);
        results.push({ runId, verdict: result.verdict, violations: result.violations });
        await insertContractEvaluation(db, {
          contractId: contract.id,
          runId: run.id,
          specId: run.specId,
          verdict: result.verdict,
          violations: result.violations,
          artifactDigest: contract.digest,
        });
      }
      return { contract, results };
    },

    async approveForGate(contract) {
      const approved = await getApprovedContract(db, contract.subject, contract.kind, config);
      return approved?.id === contract.id;
    },
  };
}

export { listContractEvaluations };
