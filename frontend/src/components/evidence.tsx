"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import type { RunEvidence, Signoff, SignoffDecision } from "@/lib/backend";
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

function SignoffBadge({ decision }: { decision: SignoffDecision }) {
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

export function EvidenceTrust({
  evidence,
  signoff,
  runId,
  signoffAction,
  supersedeAction,
  defaultOpen = false,
}: {
  evidence: RunEvidence | null;
  signoff: Signoff | null;
  runId: string;
  signoffAction: (formData: FormData) => Promise<void>;
  supersedeAction: (formData: FormData) => Promise<void>;
  defaultOpen?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(defaultOpen);
  const checks = signoff?.policyResult?.checks ?? [];
  const action = signoff ? supersedeAction : signoffAction;

  const close = useCallback(() => {
    setOpen(false);
    if (defaultOpen) router.replace(pathname);
  }, [defaultOpen, pathname, router]);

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
      <Button type="button" onClick={() => setOpen(true)}>
        Record sign-off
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
                aria-labelledby="evidence-signoff-title"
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
                        id="evidence-signoff-title"
                        className="text-sm font-semibold text-neutral-800 dark:text-neutral-200"
                      >
                        Evidence and sign-off
                      </h2>
                      <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                        A sign-off records who approved this exact evidence. The digest changes if
                        any captured byte changes.
                      </p>
                    </div>
                    <Button asChild variant="outline">
                      <Link
                        href={`/dashboard/runs/${encodeURIComponent(runId)}/evidence/bundle`}
                      >
                        Download bundle
                      </Link>
                    </Button>
                  </div>

                  {evidence ? (
                    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`rounded-full px-2 py-0.5 font-medium ${
                          evidence.verified
                            ? "bg-success-100 text-success-800 dark:bg-success-900/30 dark:text-success-200"
                            : evidence.signed
                              ? "bg-warning-100 text-warning-800 dark:bg-warning-900/30 dark:text-warning-200"
                              : "bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
                        }`}
                      >
                        {evidence.verified
                          ? "Signed and verified"
                          : evidence.signed
                            ? "Signed"
                            : "Unsigned"}
                      </span>
                      <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                        {evidence.redacted ? "Secrets redacted" : "No redaction"}
                      </span>
                      {evidence.keyId ? (
                        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                          key {evidence.keyId}
                        </span>
                      ) : null}
                      <code className="truncate rounded bg-neutral-100 px-2 py-0.5 font-mono text-[11px] text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                        {evidence.digest}
                      </code>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
                      Evidence summary unavailable.
                    </p>
                  )}

                  {signoff ? (
                    <div className="mt-5 rounded-xl border border-neutral-200 p-3 dark:border-neutral-800">
                      <div className="flex flex-wrap items-center gap-2">
                        <SignoffBadge decision={signoff.decision} />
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

                  <form action={action} className="mt-5 grid gap-3 sm:grid-cols-[10rem_1fr]">
                    <input type="hidden" name="runId" value={runId} />
                    {signoff ? <input type="hidden" name="signoffId" value={signoff.id} /> : null}
                    <input type="hidden" name="redirectTo" value={`/dashboard/runs/${runId}`} />
                    <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                      Decision
                      <select
                        name="decision"
                        defaultValue={signoff?.decision ?? "approved"}
                        className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                      >
                        <option value="approved">Approve</option>
                        <option value="rejected">Reject</option>
                        <option value="needs_work">Needs work</option>
                      </select>
                    </label>
                    <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                      Note
                      <textarea
                        name="comment"
                        rows={2}
                        placeholder="Why this decision?"
                        className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                      />
                    </label>
                    <label className="flex items-center gap-2 text-xs text-neutral-600 sm:col-start-2 dark:text-neutral-400">
                      <input type="checkbox" name="override" className="h-4 w-4" />
                      Override a non-passing run (needs a note)
                    </label>
                    <div className="sm:col-start-2">
                      <SubmitButton pendingLabel={signoff ? "Replacing…" : "Recording…"}>
                        {signoff ? "Replace sign-off" : "Record sign-off"}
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
