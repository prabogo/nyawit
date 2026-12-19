export const SIGNOFF_DECISIONS = ["approved", "rejected", "needs_work"] as const;

export type SignoffDecision = (typeof SIGNOFF_DECISIONS)[number];

export const SIGNOFF_DECISION_LABELS: Record<SignoffDecision, string> = {
  approved: "Approved",
  rejected: "Rejected",
  needs_work: "Needs work",
};

export const SIGNOFF_DECISION_TONES: Record<
  SignoffDecision,
  "ok" | "bad" | "warn"
> = {
  approved: "ok",
  rejected: "bad",
  needs_work: "warn",
};

export type SignoffTargetType = "run" | "flow_run" | "contract";

export type PolicyCheck = {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
};

export type PolicyResult = {
  passed: boolean;
  checks: PolicyCheck[];
};

export type Signoff = {
  id: string;
  targetType: SignoffTargetType;
  targetId: string;
  decision: SignoffDecision;
  reviewerSub: string | null;
  reviewerName: string | null;
  reviewerEmail: string | null;
  comment: string | null;
  evidenceDigest: string;
  policyResult: PolicyResult;
  signature: string | null;
  keyId: string | null;
  supersedesId: string | null;
  createdAt: string;
  suiteId: string | null;
  suiteKey: string | null;
  suiteName: string | null;
  specId: string | null;
  specName: string | null;
};

export function isSignoffDecision(value: string): value is SignoffDecision {
  return (SIGNOFF_DECISIONS as readonly string[]).includes(value);
}