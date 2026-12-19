"use client";

import { useCallback, useEffect, useState } from "react";

import type { Contract } from "@/lib/contracts-api";
import type { Signoff, SignoffDecision } from "@/lib/backend";
import { Button, CardBody } from "./ui";
import { SubmitButton } from "./submit-button";

const DECISION_LABELS: Record<SignoffDecision, string> = {
  approved: "Approve",
  rejected: "Reject",
  needs_work: "Needs work",
};

const DECISION_TONE: Record<SignoffDecision, string> = {
  approved: "bg-success-100 text-success-800 dark:bg-success-900/30 dark:text-success-200",
  rejected: "bg-error-100 text-error-800 dark:bg-error-900/30 dark:text-error-200",
  needs_work: "bg-warning-100 text-warning-800 dark:bg-warning-900/30 dark:text-warning-200",
};

function DecisionBadge({ decision }: { decision: SignoffDecision }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${DECISION_TONE[decision]}`}
    >
      {DECISION_LABELS[decision]}
    </span>
  );
}

function Check({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <li className="flex items-start gap-2">
      <span
        aria-hidden
        className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
          ok
            ? "bg-success-100 text-success-700 dark:bg-success-900/40 dark:text-success-300"
            : "bg-warning-100 text-warning-700 dark:bg-warning-900/40 dark:text-warning-300"
        }`}
      >
        {ok ? "✓" : "!"}
      </span>
      <span className="text-xs text-neutral-600 dark:text-neutral-300">
        <span className="font-medium text-neutral-800 dark:text-neutral-100">{label}</span>
        {" — "}
        {detail}
      </span>
    </li>
  );
}

export function ContractDecision({
  contract,
  signoff,
  approveAction,
  rejectAction,
}: {
  contract: Contract;
  signoff: Signoff | null;
  approveAction: (formData: FormData) => Promise<void>;
  rejectAction: (formData: FormData) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [decision, setDecision] = useState<"approved" | "rejected">(
    signoff?.decision === "rejected" || contract.status === "rejected"
      ? "rejected"
      : "approved",
  );
  const [checkedStates, setCheckedStates] = useState<string[]>([]);
  const [promoteDerived, setPromoteDerived] = useState(false);
  const [trace, setTrace] = useState<string[]>([]);
  const isUi = contract.kind === "ui-mockup";
  const states = contract.manifest?.states ?? [];
  const checks = signoff?.policyResult?.checks ?? [];
  const allStatesChecked =
    !isUi || (states.length > 0 && states.every((state) => checkedStates.includes(state)));
  const canSubmit =
    decision === "rejected" ||
    (allStatesChecked && (contract.provenance !== "derived" || promoteDerived));

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, close]);

  return (
    <>
      <Button
        type="button"
        onClick={() => {
          setOpen(true);
          setTrace((current) => [
            ...current,
            `${new Date().toISOString()} opened`,
          ]);
        }}
      >
        Record decision
      </Button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-black/40"
            onClick={close}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="contract-decision-title"
            className="relative z-10 max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-neutral-200 bg-white shadow-xl dark:border-neutral-800 dark:bg-neutral-900"
          >
            <button
              type="button"
              onClick={close}
              aria-label="Close"
              className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
            <CardBody className="pt-6">
              <div className="flex flex-wrap items-start justify-between gap-3 pr-8">
                <div>
                  <h2
                    id="contract-decision-title"
                    className="text-sm font-semibold text-neutral-800 dark:text-neutral-200"
                  >
                    Contract decision
                  </h2>
                  <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                    A decision records who approved or rejected this exact contract
                    digest. The digest changes if the contract changes.
                  </p>
                </div>
                <span className="font-mono text-xs text-neutral-500 dark:text-neutral-400">
                  {contract.subject}
                </span>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                  {contract.provenance}
                </span>
                <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                  digest {contract.digest.slice(0, 16)}…
                </span>
              </div>

              {signoff ? (
                <div className="mt-5 rounded-xl border border-neutral-200 p-3 dark:border-neutral-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <DecisionBadge decision={signoff.decision} />
                    <span className="text-xs text-neutral-500 dark:text-neutral-400">
                      {signoff.reviewerName ?? signoff.reviewerSub ?? "Unknown reviewer"} ·{" "}
                      {signoff.createdAt
                        ? new Date(signoff.createdAt).toLocaleString()
                        : "unknown time"}
                    </span>
                    {signoff.verified ? (
                      <span className="text-xs text-success-700 dark:text-success-300">
                        verified
                      </span>
                    ) : null}
                  </div>
                  {signoff.comment ? (
                    <p className="mt-2 whitespace-pre-wrap text-xs text-neutral-700 dark:text-neutral-300">
                      {signoff.comment}
                    </p>
                  ) : null}
                  {checks.length > 0 ? (
                    <ul className="mt-3 space-y-1.5">
                      {checks.map((check) => (
                        <Check
                          key={check.id}
                          ok={check.ok}
                          label={check.label}
                          detail={check.detail}
                        />
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              <form
                action={decision === "approved" ? approveAction : rejectAction}
                className="mt-5 grid gap-3 sm:grid-cols-[10rem_1fr]"
              >
                <input type="hidden" name="contractId" value={contract.id} />
                <input type="hidden" name="reviewTrace" value={JSON.stringify(trace)} />
                {checkedStates.map((state) => (
                  <input key={state} type="hidden" name="reviewedStates" value={state} />
                ))}
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Decision
                  <select
                    name="decision"
                    value={decision}
                    onChange={(event) => {
                      const next = event.target.value as "approved" | "rejected";
                      setDecision(next);
                      setTrace((current) => [
                        ...current,
                        `${new Date().toISOString()} decision:${next}`,
                      ]);
                    }}
                    className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                  >
                    <option value="approved">Approve</option>
                    <option value="rejected">Reject</option>
                  </select>
                </label>
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Note
                  <textarea
                    name="comment"
                    rows={2}
                    required={decision === "rejected"}
                    placeholder="Why this decision?"
                    className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                  />
                </label>
                {isUi && decision === "approved" ? (
                  <div className="sm:col-start-2">
                    <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                      Declared states
                    </span>
                    <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                      Tick every state before approving.
                    </p>
                    <div className="mt-2 space-y-2">
                      {states.map((state) => (
                        <label key={state} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={checkedStates.includes(state)}
                            onChange={(event) => {
                              const next = event.target.checked
                                ? [...checkedStates, state]
                                : checkedStates.filter((entry) => entry !== state);
                              setCheckedStates(next);
                              setTrace((current) => [
                                ...current,
                                `${new Date().toISOString()} ${event.target.checked ? "tick" : "untick"}:${state}`,
                              ]);
                            }}
                          />
                          <span>{state}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ) : null}
                {contract.provenance === "derived" && decision === "approved" ? (
                  <label className="flex items-start gap-2 text-xs text-neutral-600 sm:col-start-2 dark:text-neutral-400">
                    <input
                      type="checkbox"
                      name="promoteDerived"
                      checked={promoteDerived}
                      onChange={(event) => setPromoteDerived(event.target.checked)}
                    />
                    <span>
                      I reviewed this derived contract
                      {contract.sourceRunId ? ` (run ${contract.sourceRunId})` : ""} and adopt
                      it as an authored contract.
                    </span>
                  </label>
                ) : null}
                <div className="sm:col-start-2">
                  <SubmitButton
                    pendingLabel="Recording…"
                    disabled={!canSubmit}
                  >
                    Record decision
                  </SubmitButton>
                </div>
              </form>
            </CardBody>
          </div>
        </div>
      ) : null}
    </>
  );
}
