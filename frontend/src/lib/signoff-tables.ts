import type { Signoff, SignoffDecision } from "./backend";
import {
  distinctChoices,
  formatDateTime,
  type FilterChoice,
} from "./suite-tables";

export const SIGNOFF_DECISION_LABELS: Record<SignoffDecision, string> = {
  approved: "Approved",
  rejected: "Rejected",
  needs_work: "Needs work",
};

export type SignoffRow = {
  id: string;
  decision: SignoffDecision;
  decisionLabel: string;
  suiteId: string;
  suiteLabel: string;
  specId: string;
  specLabel: string;
  runId: string;
  targetType: Signoff["targetType"];
  reviewer: string;
  digest: string;
  digestShort: string;
  createdAt: string;
  createdAtLabel: string;
};

export function signoffRows(signoffs: readonly Signoff[]): SignoffRow[] {
  return signoffs.map((signoff) => {
    const suiteId = signoff.suiteId ?? "";
    const suiteLabel = signoff.suiteName ?? signoff.suiteKey ?? "—";
    const specId = signoff.specId ?? "";
    const specLabel =
      signoff.specName ?? (signoff.specId ? "Deleted spec" : "—");

    return {
      id: signoff.id,
      decision: signoff.decision,
      decisionLabel: SIGNOFF_DECISION_LABELS[signoff.decision],
      suiteId,
      suiteLabel,
      specId,
      specLabel,
      runId: signoff.targetId,
      targetType: signoff.targetType,
      reviewer: signoff.reviewerName ?? signoff.reviewerSub ?? "Unknown",
      digest: signoff.evidenceDigest,
      digestShort: `${signoff.evidenceDigest.slice(0, 12)}…`,
      createdAt: signoff.createdAt ?? "",
      createdAtLabel: formatDateTime(signoff.createdAt),
    };
  });
}

export function signoffSuiteChoices(
  rows: readonly SignoffRow[],
): FilterChoice[] {
  return distinctChoices(
    rows.filter((row) => row.suiteId !== ""),
    "suiteLabel",
  );
}
