import type { Database } from "../db/client";
import type { AuthenticatedUser } from "../types";
import { recordAuditEvent } from "./audit-store";
import { canonicalJson, sha256Hex, type EvidenceService } from "./evidence";
import { evaluateSignoffPolicy, validateSignoff, type SignoffPayload } from "./signoff-policy";
import {
  getSignoff,
  insertSignoff,
  latestSignoff,
  listSignoffs,
  type SignoffInsert,
} from "./signoff-store";
import type { PolicyCheck, Signoff } from "./signoff-model";
import type { Run } from "./suite-model";
import { getRun } from "./suite-store";

export class SignoffError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "SignoffError";
  }
}

export type SignoffService = {
  createForRun(runId: string, user: AuthenticatedUser, payload: SignoffPayload): Promise<Signoff>;
  supersede(signoffId: string, user: AuthenticatedUser, payload: SignoffPayload): Promise<Signoff>;
  list(filters: { targetType?: string | null; targetId?: string | null; decision?: string | null; limit?: number | null }): Promise<Signoff[]>;
  get(signoffId: string): Promise<Signoff | null>;
  latestForRun(runId: string): Promise<Signoff | null>;
  verify(signoff: Signoff): boolean;
};

export type SignoffServiceOptions = {
  cycleGate?: (run: Run) => Promise<PolicyCheck | null>;
  contractGate?: (run: Run) => Promise<PolicyCheck | null>;
  requireCycle?: boolean;
  requireContract?: boolean;
};

export function createSignoffService(
  db: Database,
  evidence: EvidenceService,
  options: SignoffServiceOptions = {},
): SignoffService {
  function payloadDigest(signoff: {
    targetType: string;
    targetId: string;
    decision: string;
    reviewerSub: string | null;
    evidenceDigest: string;
    policyResult: unknown;
    createdAt: string;
  }): string {
    return sha256Hex(
      canonicalJson({
        targetType: signoff.targetType,
        targetId: signoff.targetId,
        decision: signoff.decision,
        reviewerSub: signoff.reviewerSub,
        evidenceDigest: signoff.evidenceDigest,
        policyResult: signoff.policyResult,
        createdAt: signoff.createdAt,
      }),
    );
  }

  async function create(
    targetType: "run" | "flow_run",
    targetId: string,
    user: AuthenticatedUser,
    payload: SignoffPayload,
    supersedesId: string | null,
  ): Promise<Signoff> {
    const run = await getRun(db, targetId);
    if (!run) {
      throw new SignoffError(404, "Run does not exist");
    }

    const validation = validateSignoff(run, payload);
    if (!validation.ok) {
      throw new SignoffError(validation.status, validation.message);
    }

    const active = await latestSignoff(db, targetType, targetId);
    if (active && active.id !== supersedesId) {
      throw new SignoffError(
        409,
        `This run is already signed off (${active.decision}). Supersede that sign-off instead.`,
      );
    }
    const cycleCheck = options.cycleGate ? await options.cycleGate(run) : null;
    if (
      options.requireCycle &&
      payload.decision === "approved" &&
      cycleCheck &&
      !cycleCheck.ok
    ) {
      throw new SignoffError(422, cycleCheck.detail);
    }

    const contractCheck = options.contractGate ? await options.contractGate(run) : null;
    if (
      options.requireContract &&
      payload.decision === "approved" &&
      contractCheck &&
      !contractCheck.ok
    ) {
      throw new SignoffError(422, contractCheck.detail);
    }
    const policyResult = evaluateSignoffPolicy(
      run,
      evidence.enabled,
      cycleCheck,
      contractCheck ? [contractCheck] : [],
    );
    const createdAt = new Date().toISOString();
    const reviewerSub = user.subject ?? null;
    const digest = payloadDigest({
      targetType,
      targetId,
      decision: payload.decision,
      reviewerSub,
      evidenceDigest: run.evidenceDigest!,
      policyResult,
      createdAt,
    });

    const signed = evidence.signDigest(digest);

    const input: SignoffInsert = {
      targetType,
      targetId,
      decision: payload.decision,
      reviewerSub,
      reviewerName: user.name ?? user.username ?? null,
      reviewerEmail: user.email ?? null,
      comment: payload.comment ?? null,
      evidenceDigest: run.evidenceDigest!,
      policyResult,
      signature: signed?.signature ?? null,
      keyId: signed?.keyId ?? null,
      supersedesId,
      createdAt,
    };

    const signoff = await insertSignoff(db, input);

    await recordAuditEvent(db, {
      actorSub: reviewerSub,
      actorName: input.reviewerName,
      action: supersedesId ? "signoff.supersede" : "signoff.create",
      subjectType: targetType,
      subjectId: targetId,
      detail: {
        signoffId: signoff.id,
        decision: signoff.decision,
        evidenceDigest: signoff.evidenceDigest,
        supersedesId,
      },
    });

    return signoff;
  }

  return {
    createForRun(runId, user, payload) {
      return create("run", runId, user, payload, null);
    },

    supersede(signoffId, user, payload) {
      return (async () => {
        const previous = await getSignoff(db, signoffId);
        if (!previous) {
          throw new SignoffError(404, "Sign-off does not exist");
        }
        if (previous.targetType !== "run") {
          throw new SignoffError(422, "Only run sign-offs can be superseded here");
        }
        return create("run", previous.targetId, user, payload, previous.id);
      })();
    },

    list(filters) {
      return listSignoffs(db, filters);
    },

    get(signoffId) {
      return getSignoff(db, signoffId);
    },

    latestForRun(runId) {
      return latestSignoff(db, "run", runId);
    },

    verify(signoff) {
      if (!signoff.signature) {
        return false;
      }
      const digest = payloadDigest(signoff);
      return evidence.verifyDigest(digest, signoff.signature, signoff.keyId);
    },
  };
}