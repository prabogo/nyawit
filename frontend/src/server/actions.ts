import { redirect } from "next/navigation";

import { isPortalMember } from "@/lib/groups";
import { getPortalAuth } from "./portal-auth";

export async function requirePortalToken(): Promise<string> {
  const auth = await getPortalAuth();
  if (!auth.authenticated || !auth.accessToken) {
    redirect("/login");
  }
  if (!auth.localMode && !isPortalMember(auth.groups)) {
    redirect("/unauthorized");
  }
  return auth.accessToken;
}

export function fail(path: string, message: string): never {
  const separator = path.includes("?") ? "&" : "?";
  redirect(`${path}${separator}error=${encodeURIComponent(message)}`);
}

export function redirectTarget(form: FormData, fallback: string): string {
  const value = form.get("redirectTo");
  return typeof value === "string" && value.startsWith("/") ? value : fallback;
}
