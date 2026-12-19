"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { mutateBackend } from "@/lib/backend";
import type { ApiTokenSummary } from "@/lib/mcp";
import { requirePortalToken } from "@/server/actions";


export type CreateApiTokenState = {
  error?: string;
  secret?: string;
  name?: string;
};

export async function createApiTokenAction(
  _previous: CreateApiTokenState,
  formData: FormData,
): Promise<CreateApiTokenState> {
  const token = await requirePortalToken();
  const name = String(formData.get("name") ?? "").trim();

  if (name === "") {
    return { error: "Give the token a name." };
  }

  const result = await mutateBackend<{ token: ApiTokenSummary; secret: string }>(
    token,
    "/api/tokens",
    "POST",
    { name },
  );

  if (!result.ok) {
    return { error: result.error };
  }

  revalidatePath("/dashboard/mcp");
  return { secret: result.data.secret, name: result.data.token.name };
}

export async function revokeApiTokenAction(formData: FormData): Promise<void> {
  const token = await requirePortalToken();
  const id = String(formData.get("tokenId") ?? "");

  const result = await mutateBackend(
    token,
    `/api/tokens/${encodeURIComponent(id)}`,
    "DELETE",
  );

  if (!result.ok) {
    redirect(`/dashboard/mcp?error=${encodeURIComponent(result.error)}`);
  }

  revalidatePath("/dashboard/mcp");
  redirect("/dashboard/mcp?revoked=1");
}
