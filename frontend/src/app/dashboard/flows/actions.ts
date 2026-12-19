"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { fail, redirectTarget, requirePortalToken } from "@/server/actions";
import {
  deleteE2eFlow,
  deleteE2eFlowRun,
  runE2eFlow,
  saveE2eFlow,
} from "@/lib/flow-api";
import { parseE2eFlowForm } from "@/lib/flows";

function revalidateFlows(): void {
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/flows");
  revalidatePath("/dashboard/flows/runs");
  revalidatePath("/dashboard/runs");
}

export async function saveE2eFlowAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const flowId = String(form.get("flowId") ?? "").trim();
  const payload = parseE2eFlowForm(form);

  const back = redirectTarget(form, flowId ? `/dashboard/flows/${flowId}/edit` : "/dashboard/flows/new");

  if (!payload.key) {
    fail(back, "A flow needs a key, e.g. `checkout`.");
  }
  if (payload.steps.length === 0) {
    fail(back, "A flow needs at least one step.");
  }

  const result = await saveE2eFlow(token, payload, flowId || null);
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidateFlows();
  redirect(`/dashboard/flows/${encodeURIComponent(result.data.id)}`);
}

export async function deleteE2eFlowAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const flowId = String(form.get("flowId") ?? "");

  const result = await deleteE2eFlow(token, flowId);
  if (!result.ok) {
    fail(`/dashboard/flows/${encodeURIComponent(flowId)}/edit`, result.error);
  }

  revalidateFlows();
  redirect("/dashboard/flows");
}

export async function runE2eFlowAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const flowId = String(form.get("flowId") ?? "");

  const environment = String(form.get("environment") ?? "").trim() || null;
  const result = await runE2eFlow(token, flowId, { environment });
  if (!result.ok) {
    fail(`/dashboard/flows/${encodeURIComponent(flowId)}`, result.error);
  }

  revalidateFlows();
  redirect(`/dashboard/flows/runs/${encodeURIComponent(result.data.id)}`);
}

export async function deleteE2eFlowRunAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const runId = String(form.get("runId") ?? "");
  const flowId = String(form.get("flowId") ?? "");

  const result = await deleteE2eFlowRun(token, runId);
  if (!result.ok) {
    fail(`/dashboard/flows/runs/${encodeURIComponent(runId)}`, result.error);
  }

  revalidateFlows();
  redirect(
    flowId ? `/dashboard/flows/${encodeURIComponent(flowId)}` : "/dashboard/flows/runs",
  );
}
