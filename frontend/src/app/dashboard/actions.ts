"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { fail, redirectTarget, requirePortalToken } from "@/server/actions";
import {
  attachRecordingFile,
  createEnvironment,
  createSignoff,
  deleteEnvironment,
  deleteAsset,
  mutateBackend,
  runSpec,
  saveRecording,
  setSpecQuarantine,
  startRecording,
  stopRecording,
  supersedeSignoff,
  updateEnvironment,
  uploadAsset,
} from "@/lib/backend";
import { SIGNOFF_DECISIONS, type SignoffDecision } from "@/lib/backend";
import {
  abandonTestCycle,
  runTestCycleStage,
  startTestCycle,
} from "@/lib/test-cycle-api";
import type { TestCycleStage } from "@/lib/test-cycle";
import { parseSuiteForm, parseSpecForm } from "@/lib/suite";
import { parseBlueprintForm } from "@/lib/spec-blueprint";
import {
  approveContract,
  rejectContract,
  requestContractReview,
} from "@/lib/contracts-api";


function revalidateSuites(): void {
  revalidatePath("/dashboard/suites");
  revalidatePath("/dashboard/specs");
  revalidatePath("/dashboard/runs");
}

export async function createSuiteAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const back = redirectTarget(form, "/dashboard/suites/new");
  const payload = parseSuiteForm(form);

  if (!payload.key) {
    fail(back, "A suite needs a key, e.g. `my-suite`.");
  }

  const result = await mutateBackend<{ id: string }>(
    token,
    "/api/suites",
    "POST",
    payload,
  );
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidateSuites();
  redirect(`/dashboard/suites/${encodeURIComponent(result.data.id)}`);
}

export async function updateSuiteAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const suiteId = String(form.get("suiteId") ?? "");
  const back = redirectTarget(
    form,
    `/dashboard/suites/${encodeURIComponent(suiteId)}/edit`,
  );

  const result = await mutateBackend(
    token,
    `/api/suites/${encodeURIComponent(suiteId)}`,
    "PUT",
    parseSuiteForm(form),
  );
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidateSuites();
  redirect(back);
}

export async function deleteSuiteAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const suiteId = String(form.get("suiteId") ?? "");

  const result = await mutateBackend(
    token,
    `/api/suites/${encodeURIComponent(suiteId)}`,
    "DELETE",
  );
  if (!result.ok) {
    fail(`/dashboard/suites/${encodeURIComponent(suiteId)}/edit`, result.error);
  }

  revalidateSuites();
  redirect("/dashboard/suites");
}

export async function saveSpecAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const specId = String(form.get("specId") ?? "");
  const payload = parseSpecForm(form);

  const suiteId = String(form.get("suiteId") ?? payload.suiteId);
  const back = redirectTarget(
    form,
    suiteId
      ? `/dashboard/specs/builder?suite=${encodeURIComponent(suiteId)}`
      : "/dashboard/specs/builder",
  );

  if (!payload.suiteId) {
    fail(back, "Select the suite this spec belongs to.");
  }
  if (!payload.name) {
    fail(back, "A spec needs a name with at least one letter or digit.");
  }
  if (payload.content.trim() === "") {
    fail(back, "A spec needs a source file.");
  }

  const result = specId
    ? await mutateBackend<{ id: string }>(
        token,
        `/api/specs/${encodeURIComponent(specId)}`,
        "PATCH",
        payload,
      )
    : await mutateBackend<{ id: string }>(token, "/api/specs", "POST", payload);

  if (!result.ok) {
    fail(back, result.error);
  }

  revalidateSuites();
  redirect(`/dashboard/specs/${encodeURIComponent(result.data.id)}`);
}

export async function createSpecFromBlueprintAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const payload = parseBlueprintForm(form);
  const suiteId = String(form.get("suiteId") ?? payload.suiteId);
  const back = redirectTarget(
    form,
    suiteId
      ? `/dashboard/specs/builder?suite=${encodeURIComponent(suiteId)}`
      : "/dashboard/specs/builder",
  );

  if (!payload.suiteId) {
    fail(back, "Select the suite this spec belongs to.");
  }
  if (!payload.name) {
    fail(back, "A spec needs a name with at least one letter or digit.");
  }
  if (!payload.test) {
    fail(back, "The test form could not be read. Reload and try again.");
  }

  const result = await mutateBackend<{ id: string }>(
    token,
    "/api/specs/blueprint",
    "POST",
    payload,
  );
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidateSuites();
  redirect(`/dashboard/specs/${encodeURIComponent(result.data.id)}`);
}

export async function deleteSpecAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const specId = String(form.get("specId") ?? "");
  const suiteId = String(form.get("suiteId") ?? "");

  const result = await mutateBackend(
    token,
    `/api/specs/${encodeURIComponent(specId)}`,
    "DELETE",
  );
  if (!result.ok) {
    fail(`/dashboard/specs/${specId}`, result.error);
  }

  revalidateSuites();
  redirect(
    suiteId
      ? `/dashboard/suites/${encodeURIComponent(suiteId)}`
      : "/dashboard/specs",
  );
}

export async function runSpecAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const specId = String(form.get("specId") ?? "");
  const back = redirectTarget(
    form,
    specId ? `/dashboard/specs/${specId}` : "/dashboard/specs",
  );

  const banner = String(form.get("banner") ?? "");
  if (banner) {
    redirect(back);
  }

  const environment = String(form.get("environment") ?? "").trim() || null;
  const result = await runSpec(token, specId, { environment });
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidateSuites();
  revalidatePath(`/dashboard/specs/${specId}`);
  redirect(`/dashboard/runs/${encodeURIComponent(result.data.id)}`);
}

export async function setSpecQuarantineAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const specId = String(form.get("specId") ?? "");
  const back = redirectTarget(
    form,
    specId ? `/dashboard/specs/${specId}` : "/dashboard/specs",
  );

  if (!specId) {
    fail(back, "The spec being quarantined is missing.");
  }

  const quarantined = form.get("quarantined") === "true";
  const reason = String(form.get("reason") ?? "").trim() || null;
  const result = await setSpecQuarantine(token, specId, {
    quarantined,
    reason,
  });
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidateSuites();
  revalidatePath(`/dashboard/specs/${specId}`);
  redirect(back);
}

export async function startTestCycleAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const specId = String(form.get("specId") ?? "");
  const back = redirectTarget(
    form,
    specId ? `/dashboard/specs/${specId}` : "/dashboard/review",
  );

  if (!specId) {
    fail(back, "A test cycle needs a spec.");
  }

  const result = await startTestCycle(token, specId);
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidatePath("/dashboard/review");
  revalidatePath(`/dashboard/specs/${specId}`);
  redirect(`/dashboard/cycles/${encodeURIComponent(result.data.cycle.id)}`);
}

export async function runTestStageAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const cycleId = String(form.get("cycleId") ?? "");
  const stage = String(form.get("stage") ?? "") as TestCycleStage;
  const back = cycleId
    ? `/dashboard/cycles/${encodeURIComponent(cycleId)}`
    : "/dashboard/review";

  if (!cycleId) {
    fail(back, "A test cycle run needs a cycle.");
  }

  const result = await runTestCycleStage(token, cycleId, { stage });
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidatePath("/dashboard/review");
  revalidatePath(`/dashboard/cycles/${encodeURIComponent(cycleId)}`);
  revalidatePath("/dashboard/runs");
  redirect(`/dashboard/runs/${encodeURIComponent(result.data.run.id)}`);
}

export async function abandonTestCycleAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const cycleId = String(form.get("cycleId") ?? "");
  const back = cycleId
    ? `/dashboard/cycles/${encodeURIComponent(cycleId)}`
    : "/dashboard/review";

  if (!cycleId) {
    fail(back, "A test cycle needs a cycle.");
  }

  const result = await abandonTestCycle(token, cycleId);
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidatePath("/dashboard/review");
  redirect(back);
}

export async function deleteRunAction(form: FormData): Promise<void> {  const token = await requirePortalToken();
  const runId = String(form.get("runId") ?? "");
  const specId = String(form.get("specId") ?? "");

  const result = await mutateBackend(
    token,
    `/api/runs/${encodeURIComponent(runId)}`,
    "DELETE",
  );
  if (!result.ok) {
    fail(`/dashboard/runs/${runId}`, result.error);
  }

  revalidateSuites();
  redirect(specId ? `/dashboard/specs/${specId}` : "/dashboard/runs");
}

export async function uploadAssetAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const back = redirectTarget(form, "/dashboard/assets");
  const file = form.get("file");

  if (
    !file ||
    typeof file === "string" ||
    typeof file.arrayBuffer !== "function" ||
    file.size === 0
  ) {
    fail(back, "Choose a file to upload.");
  }

  const name = String(form.get("name") ?? "").trim();
  const dataBase64 = Buffer.from(await file.arrayBuffer()).toString("base64");

  const result = await uploadAsset(token, {
    name: name || file.name,
    fileName: file.name || "upload.bin",
    contentType: file.type || undefined,
    dataBase64,
  });
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidatePath("/dashboard/assets");
  redirect(back);
}

export async function deleteAssetAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const back = redirectTarget(form, "/dashboard/assets");
  const assetId = String(form.get("assetId") ?? "");
  if (!assetId) {
    fail(back, "Pick a file to delete.");
  }

  const result = await deleteAsset(token, assetId);
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidatePath("/dashboard/assets");
  redirect(back);
}

function recordingHref(sessionId: string, viewerUrl: string | null): string {
  const base = `/dashboard/specs/record?session=${encodeURIComponent(sessionId)}`;
  return viewerUrl
    ? `${base}&viewer=${encodeURIComponent(viewerUrl)}`
    : base;
}

export async function startRecordingAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const back = redirectTarget(form, "/dashboard/specs/record");
  const suiteId = String(form.get("suiteId") ?? "");
  const url = String(form.get("url") ?? "").trim();
  const browser = String(form.get("browser") ?? "").trim();

  if (!suiteId) {
    fail(back, "Select a suite to record against.");
  }
  if (!url) {
    fail(back, "Enter the page to start recording from.");
  }

  const result = await startRecording(token, {
    suiteId,
    url,
    browser: browser || null,
  });
  if (!result.ok) {
    fail(back, result.error);
  }

  redirect(recordingHref(result.data.id, result.data.viewerUrl));
}

export async function stopRecordingAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const sessionId = String(form.get("sessionId") ?? "");
  const back = redirectTarget(form, "/dashboard/specs/record");
  if (!sessionId) {
    fail(back, "Recording session is missing.");
  }

  const result = await stopRecording(token, sessionId);
  if (!result.ok) {
    fail(back, result.error);
  }

  redirect(
    `${recordingHref(sessionId, null)}&stopped=1${
      form.get("viewer") ? `&viewer=${encodeURIComponent(String(form.get("viewer")))}` : ""
    }`,
  );
}

export async function attachRecordingFileAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const sessionId = String(form.get("sessionId") ?? "");
  const assetId = String(form.get("assetId") ?? "");
  const viewer = form.get("viewer");
  const back = redirectTarget(form, recordingHref(sessionId, null));
  if (!sessionId || !assetId) {
    fail(back, "Pick a file to attach.");
  }

  const result = await attachRecordingFile(token, sessionId, assetId);
  if (!result.ok) {
    fail(back, result.error);
  }

  redirect(
    `${recordingHref(sessionId, null)}&attached=1${
      viewer ? `&viewer=${encodeURIComponent(String(viewer))}` : ""
    }`,
  );
}

export async function saveRecordingAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const sessionId = String(form.get("sessionId") ?? "");
  const back = redirectTarget(form, "/dashboard/specs/record");
  const name = String(form.get("name") ?? "").trim();
  const description = String(form.get("description") ?? "").trim();

  if (!name) {
    fail(back, "A spec needs a name.");
  }

  const result = await saveRecording(token, sessionId, {
    name,
    description: description || null,
  });
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidateSuites();
  redirect(`/dashboard/specs/${encodeURIComponent(result.data.id)}`);
}

export async function updateScenarioAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const specId = String(form.get("specId") ?? "");
  const back = redirectTarget(
    form,
    specId ? `/dashboard/specs/${encodeURIComponent(specId)}/edit` : "/dashboard/specs",
  );
  const payload = parseBlueprintForm(form);

  if (!specId) {
    fail(back, "The spec being edited is missing.");
  }
  if (!payload.name) {
    fail(back, "A spec needs a name with at least one letter or digit.");
  }
  if (!payload.test) {
    fail(back, "The scenario form could not be read. Reload and try again.");
  }

  const result = await mutateBackend(
    token,
    `/api/specs/${encodeURIComponent(specId)}/scenario`,
    "PATCH",
    payload,
  );
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidateSuites();
  redirect(`/dashboard/specs/${encodeURIComponent(specId)}`);
}

function parseDecision(value: FormDataEntryValue | null): SignoffDecision | null {
  if (typeof value !== "string") {
    return null;
  }
  return (SIGNOFF_DECISIONS as readonly string[]).includes(value)
    ? (value as SignoffDecision)
    : null;
}

function revalidateSignoffs(runId?: string | null): void {
  revalidatePath("/dashboard/signoffs");
  revalidatePath("/dashboard/runs");
  if (runId) {
    revalidatePath(`/dashboard/runs/${encodeURIComponent(runId)}`);
  }
}

export async function signoffRunAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const runId = String(form.get("runId") ?? "");
  const back = redirectTarget(
    form,
    runId ? `/dashboard/runs/${encodeURIComponent(runId)}` : "/dashboard/runs",
  );
  const decision = parseDecision(form.get("decision"));
  const comment = String(form.get("comment") ?? "").trim();
  const override = form.get("override") === "on";

  if (!runId) {
    fail(back, "The run being signed off is missing.");
  }
  if (!decision) {
    fail(back, "Choose approve, reject or needs work.");
  }

  const result = await createSignoff(token, runId, {
    decision,
    ...(comment ? { comment } : {}),
    ...(override ? { override } : {}),
  });
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidateSignoffs(runId);
  redirect(back);
}

export async function supersedeSignoffAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const signoffId = String(form.get("signoffId") ?? "");
  const runId = String(form.get("runId") ?? "");
  const back = redirectTarget(
    form,
    runId ? `/dashboard/runs/${encodeURIComponent(runId)}` : "/dashboard/signoffs",
  );
  const decision = parseDecision(form.get("decision"));
  const comment = String(form.get("comment") ?? "").trim();
  const override = form.get("override") === "on";

  if (!signoffId) {
    fail(back, "The sign-off being replaced is missing.");
  }
  if (!decision) {
    fail(back, "Choose approve, reject or needs work.");
  }

  const result = await supersedeSignoff(token, signoffId, {
    decision,
    ...(comment ? { comment } : {}),
    ...(override ? { override } : {}),
  });
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidateSignoffs(runId);
  redirect(back);
}

export async function createEnvironmentAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const back = "/dashboard/environments";
  const key = String(form.get("key") ?? "").trim();
  const name = String(form.get("name") ?? "").trim();
  const description = String(form.get("description") ?? "").trim();

  if (!key) {
    fail(back, "An environment needs a key, e.g. `preprod`.");
  }
  if (!name) {
    fail(back, "An environment needs a name.");
  }

  const result = await createEnvironment(token, {
    key,
    name,
    description: description === "" ? null : description,
    isDefault: form.get("isDefault") === "on",
  });
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidatePath("/dashboard/environments");
  redirect(back);
}

export async function deleteEnvironmentAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const back = "/dashboard/environments";
  const environmentId = String(form.get("environmentId") ?? "");

  const result = await deleteEnvironment(token, environmentId);
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidatePath("/dashboard/environments");
  redirect(back);
}

export async function setDefaultEnvironmentAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const back = "/dashboard/environments";
  const environmentId = String(form.get("environmentId") ?? "");

  const result = await updateEnvironment(token, environmentId, {
    isDefault: true,
  });
  if (!result.ok) {
    fail(back, result.error);
  }

  revalidatePath("/dashboard/environments");
  redirect(back);
}

export async function approveContractAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const contractId = String(form.get("contractId") ?? "");
  const back = contractId
    ? `/dashboard/review/contracts/${encodeURIComponent(contractId)}`
    : "/dashboard/review";
  if (!contractId) {
    fail(back, "A contract is required.");
  }
  const comment = String(form.get("comment") ?? "").trim();
  const reviewedStates = form
    .getAll("reviewedStates")
    .map((value) => String(value))
    .filter(Boolean);
  const promoteDerived = form.get("promoteDerived") === "on";
  let reviewTrace: unknown = null;
  const traceText = String(form.get("reviewTrace") ?? "");
  if (traceText.trim() !== "") {
    try {
      reviewTrace = JSON.parse(traceText);
    } catch {
      reviewTrace = traceText;
    }
  }
  const result = await approveContract(token, contractId, {
    ...(comment ? { comment } : {}),
    ...(promoteDerived ? { promoteDerived } : {}),
    reviewedStates,
    ...(reviewTrace !== null ? { reviewTrace } : {}),
  });
  if (!result.ok) {
    fail(back, result.error);
  }
  revalidatePath("/dashboard/review");
  revalidatePath(back);
  redirect(back);
}

export async function rejectContractAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const contractId = String(form.get("contractId") ?? "");
  const back = contractId
    ? `/dashboard/review/contracts/${encodeURIComponent(contractId)}`
    : "/dashboard/review";
  if (!contractId) {
    fail(back, "A contract is required.");
  }
  const comment = String(form.get("comment") ?? "").trim();
  if (!comment) {
    fail(back, "A rejection needs a note.");
  }
  const result = await rejectContract(token, contractId, comment);
  if (!result.ok) {
    fail(back, result.error);
  }
  revalidatePath("/dashboard/review");
  revalidatePath(back);
  redirect(back);
}

export async function requestContractReviewAction(form: FormData): Promise<void> {
  const token = await requirePortalToken();
  const contractId = String(form.get("contractId") ?? "");
  const back = contractId
    ? `/dashboard/review/contracts/${encodeURIComponent(contractId)}`
    : "/dashboard/review";
  if (!contractId) {
    fail(back, "A contract is required.");
  }
  const result = await requestContractReview(token, contractId);
  if (!result.ok) {
    fail(back, result.error);
  }
  revalidatePath("/dashboard/review");
  revalidatePath(back);
  redirect(back);
}
