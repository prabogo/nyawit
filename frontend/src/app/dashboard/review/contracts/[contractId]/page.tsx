import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { fetchContract, fetchContractDiff } from "@/lib/contracts-api";
import { fetchSignoffs } from "@/lib/backend";
import {
  apiContractExamples,
  contractArtifactJson,
  contractLabel,
  contractStatusTone,
  CONTRACT_KIND_LABELS,
  CONTRACT_STATUS_LABELS,
} from "@/lib/contracts";
import { requirePortalSession } from "@/server/session";
import { Badge, Button, Card, CardBody } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { PortalPageShell, SuiteSection } from "@/components/suite-page";
import { ContractReviewPanel } from "@/components/contract-review";
import { ContractDecision } from "@/components/contract-decision";
import {
  approveContractAction,
  rejectContractAction,
  requestContractReviewAction,
} from "@/app/dashboard/actions";

export const metadata: Metadata = {
  title: "Contract",
};

export const dynamic = "force-dynamic";

export default async function ContractPage({
  params,
}: {
  params: Promise<{ contractId: string }>;
}) {
  const session = await requirePortalSession();
  const { contractId } = await params;
  const result = await fetchContract(session.accessToken, contractId);
  if (!result.ok) {
    if (result.status === 404) {
      notFound();
    }
    return (
      <PortalPageShell session={session} section="review" title="Contract" error={result.error}>
        {null}
      </PortalPageShell>
    );
  }
  const { contract } = result.data;
  const [diffResult, signoffsResult] = await Promise.all([
    fetchContractDiff(session.accessToken, contract.id),
    fetchSignoffs(session.accessToken, {
      target: `contract:${contract.id}`,
      limit: 1,
    }),
  ]);
  const diff = diffResult.ok ? diffResult.data : null;
  const signoff = signoffsResult.ok ? (signoffsResult.data[0] ?? null) : null;
  const isUi = contract.kind === "ui-mockup";
  const examples =
    contract.kind === "api-schema" ? apiContractExamples(contract) : null;

  return (
    <PortalPageShell
      session={session}
      section="review"
      trailing={contract.id}
      title={contractLabel(contract)}
      description={
        <span className="block text-xs">
          {CONTRACT_KIND_LABELS[contract.kind]} · digest{" "}
          <code className="font-mono">{contract.digest.slice(0, 16)}…</code> ·{" "}
          {contract.provenance}
        </span>
      }
      actions={
        <>
          <Button asChild variant="outline">
            <Link href="/dashboard/review">Review queue</Link>
          </Button>
          {contract.status === "draft" || contract.status === "rejected" ? (
            <form action={requestContractReviewAction}>
              <input type="hidden" name="contractId" value={contract.id} />
              <SubmitButton pendingLabel="Requesting…">Request review</SubmitButton>
            </form>
          ) : null}
          {contract.status === "in_review" ? (
            <ContractDecision
              contract={contract}
              signoff={signoff}
              approveAction={approveContractAction}
              rejectAction={rejectContractAction}
            />
          ) : null}
        </>
      }
    >
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Badge variant={contractStatusTone(contract.status)}>
          {CONTRACT_STATUS_LABELS[contract.status]}
        </Badge>
        {contract.approvedDigest ? (
          <span className="text-xs text-neutral-500 dark:text-neutral-400">
            Approved digest{" "}
            <code className="font-mono">{contract.approvedDigest.slice(0, 16)}…</code>
          </span>
        ) : null}
        {contract.warnings.length > 0 ? (
          <Badge variant="warning">{contract.warnings.length} warning(s)</Badge>
        ) : null}
      </div>

      {contract.kind === "ui-mockup" && contract.usages.length > 0 ? (
        <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
          Used by {contract.usages.length} spec(s):{" "}
          {contract.usages.map((usage, index) => (
            <span key={`${usage.specId}:${usage.route}`}>
              {index > 0 ? ", " : ""}
              <Link
                href={`/dashboard/specs/${encodeURIComponent(usage.specId)}`}
                className="font-mono text-primary-600 hover:underline dark:text-primary-400"
              >
                {usage.specId}
              </Link>
              {" "}
              ({usage.route})
            </span>
          ))}
        </p>
      ) : null}

      {contract.warnings.length > 0 ? (
        <Card variant="default" className="mt-4">
          <CardBody className="space-y-1 pt-4 text-xs text-warning-700 dark:text-warning-300">
            {contract.warnings.map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
          </CardBody>
        </Card>
      ) : null}

      {contract.previousRejection ? (
        <Card
          variant="default"
          className="mt-4 border-error-200 dark:border-error-900/50"
        >
          <CardBody className="space-y-2 pt-4 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="error">Previous version rejected</Badge>
              <span className="text-neutral-500 dark:text-neutral-400">
                {contract.previousRejection.reviewerName ??
                  contract.previousRejection.reviewerSub ??
                  "Unknown reviewer"}
                {" · "}
                {contract.previousRejection.createdAt
                  ? new Date(contract.previousRejection.createdAt).toLocaleString()
                  : "unknown time"}
              </span>
              {contract.supersedesId ? (
                <Link
                  href={`/dashboard/review/contracts/${encodeURIComponent(contract.supersedesId)}`}
                  className="font-mono text-[11px] text-primary-600 hover:underline dark:text-primary-400"
                >
                  supersedes {contract.supersedesId.slice(0, 16)}…
                </Link>
              ) : null}
            </div>
            {contract.previousRejection.comment ? (
              <p className="whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">
                {contract.previousRejection.comment}
              </p>
            ) : null}
          </CardBody>
        </Card>
      ) : null}

      {examples ? (
        <SuiteSection
          title="Request and response examples"
          description="Generated from this contract's JSON Schema."
        >
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                Request example
              </h3>
              {Object.keys(examples.request.headers).length > 0 ? (
                <div className="mt-3">
                  <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                    Headers
                  </p>
                  <pre className="mt-1 overflow-auto whitespace-pre rounded-lg bg-neutral-50 p-3 font-mono text-xs leading-relaxed text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
                    <code>{JSON.stringify(examples.request.headers, null, 2)}</code>
                  </pre>
                </div>
              ) : null}
              <div className="mt-3">
                <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                  Body
                </p>
                {examples.request.hasBody ? (
                  <pre className="mt-1 max-h-80 overflow-auto whitespace-pre rounded-lg bg-neutral-50 p-3 font-mono text-xs leading-relaxed text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
                    <code>{JSON.stringify(examples.request.body, null, 2)}</code>
                  </pre>
                ) : (
                  <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                    No request body schema.
                  </p>
                )}
              </div>
            </div>
            <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                Response example
              </h3>
              {examples.responses.length === 0 ? (
                <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
                  No response schema.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {examples.responses.map((response) => (
                    <div key={response.status}>
                      <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                        Status{" "}
                        <span className="font-mono text-neutral-800 dark:text-neutral-200">
                          {response.status}
                        </span>
                      </p>
                      {Object.keys(response.headers).length > 0 ? (
                        <pre className="mt-1 overflow-auto whitespace-pre rounded-lg bg-neutral-50 p-3 font-mono text-xs leading-relaxed text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
                          <code>{JSON.stringify(response.headers, null, 2)}</code>
                        </pre>
                      ) : null}
                      <pre className="mt-1 max-h-80 overflow-auto whitespace-pre rounded-lg bg-neutral-50 p-3 font-mono text-xs leading-relaxed text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
                        <code>{JSON.stringify(response.body, null, 2)}</code>
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </SuiteSection>
      ) : null}

      {isUi ? (
        <ContractReviewPanel contract={contract} manifest={contract.manifest} />
      ) : (
        <SuiteSection
          title={contract.kind === "api-schema" ? "JSON Schema" : "Schema"}
          description="The stored contract artifact as JSON."
        >
          <pre className="max-h-[640px] overflow-auto whitespace-pre rounded-lg border border-neutral-200 bg-neutral-50 p-4 font-mono text-xs leading-relaxed text-neutral-800 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
            <code>{contractArtifactJson(contract)}</code>
          </pre>
        </SuiteSection>
      )}

      {diff && diff.changes.length > 0 ? (
        <SuiteSection title={`Diff vs previous (${diff.status})`}>
          <ul className="space-y-2 text-sm">
            {diff.changes.map((change) => (
              <li key={`${change.pointer}-${change.message}`}>
                <Badge variant={change.classification === "breaking" ? "error" : "info"}>
                  {change.classification}
                </Badge>{" "}
                <code className="font-mono text-xs">{change.pointer}</code>{" "}
                {change.message}
              </li>
            ))}
          </ul>
        </SuiteSection>
      ) : null}
    </PortalPageShell>
  );
}
