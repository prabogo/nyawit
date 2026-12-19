import type { Run } from "./suite-model";
import type {
  PolicyCheck,
  PolicyResult,
  SignoffDecision,
  SignoffTargetType,
} from "./signoff-model";

export type SignoffPayload = {
  decision: SignoffDecision;
  comment?: string | undefined;
  override?: boolean | undefined;
};

export function evaluateSignoffPolicy(
  run: Run,
  evidenceEnabled: boolean,
  extraCheck?: PolicyCheck | null,
  extraChecks: readonly PolicyCheck[] = [],
): PolicyResult {
  const checks: PolicyResult["checks"] = [];

  const terminal = ["passed", "failed", "errored", "unavailable", "cancelled"].includes(
    run.status,
  );
  checks.push({
    id: "decided",
    label: "Run reached a verdict",
    ok: terminal,
    detail: terminal ? `Status is ${run.status}.` : `Status is ${run.status}.`,
  });

  const executable = run.status !== "unavailable" && run.status !== "cancelled";
  checks.push({
    id: "executed",
    label: "Run actually executed",
    ok: executable,
    detail: executable
      ? "The runner produced a result."
      : run.status === "unavailable"
        ? "No runner was configured."
        : "The run was cancelled.",
  });

  checks.push({
    id: "evidence",
    label: "Evidence is content-addressed",
    ok: Boolean(run.evidenceDigest),
    detail: run.evidenceDigest
      ? `Digest ${run.evidenceDigest.slice(0, 16)}…`
      : "No evidence digest was recorded.",
  });

  if (evidenceEnabled) {
    checks.push({
      id: "signed",
      label: "Evidence is signed",
      ok: Boolean(run.evidenceSignature),
      detail: run.evidenceSignature
        ? `Key ${run.evidenceKeyId ?? "unknown"}.`
        : "Evidence was not signed.",
    });
  }

  checks.push({
    id: "spec_version",
    label: "Spec version is pinned",
    ok: run.specVersion != null,
    detail: run.specVersion != null
      ? `Version ${run.specVersion}.`
      : "Spec version is unknown.",
  });

  if (extraCheck) {
    checks.push(extraCheck);
  }
  for (const check of extraChecks) {
    checks.push(check);
  }

  return {
    passed: checks.every((check) => check.ok),
    checks,
  };
}

export type SignoffValidation = {
  ok: true;
} | {
  ok: false;
  status: number;
  message: string;
};

export function validateSignoff(
  run: Run,
  payload: SignoffPayload,
): SignoffValidation {
  if (run.status === "unavailable") {
    return {
      ok: false,
      status: 422,
      message: "A run with no runner cannot be signed off.",
    };
  }
  if (run.status === "cancelled") {
    return {
      ok: false,
      status: 422,
      message: "A cancelled run cannot be signed off.",
    };
  }
  if (run.status === "queued" || run.status === "running") {
    return {
      ok: false,
      status: 409,
      message: "Wait for the run to finish before signing off.",
    };
  }
  if (!run.evidenceDigest) {
    return {
      ok: false,
      status: 409,
      message: "This run has no evidence digest to sign.",
    };
  }

  if (payload.decision === "approved" && run.status !== "passed" && !payload.override) {
    return {
      ok: false,
      status: 422,
      message: `A ${run.status} run needs an explicit override to approve.`,
    };
  }

  if (
    payload.decision === "approved" &&
    run.status !== "passed" &&
    payload.override &&
    !payload.comment?.trim()
  ) {
    return {
      ok: false,
      status: 422,
      message: "An override needs a comment explaining why.",
    };
  }

  return { ok: true };
}

export function signoffTargetKey(
  targetType: SignoffTargetType,
  targetId: string,
): string {
  return `${targetType}:${targetId}`;
}