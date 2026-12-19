import { redirect } from "next/navigation";

import { isLocalAuthMode } from "@/lib/auth-mode";
import { isAuthenticationFailure } from "@/lib/auth-failure";

export function redirectToLogoutIfAuthenticationFailed(
  status?: number,
  reason?: string,
): void {
  if (isLocalAuthMode()) {
    return;
  }
  if (!isAuthenticationFailure(status, reason)) {
    return;
  }

  redirect(`/logout?reason=${encodeURIComponent(reason ?? "authentication_failed")}`);
}