import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { isLocalAuthMode, LOCAL_DEFAULT_USERNAME } from "@/lib/auth-mode";

export type PortalAuth = {
  authenticated: boolean;
  accessToken: string | null;
  username: string;
  groups: string[];
  localMode: boolean;
};

export async function getPortalAuth(): Promise<PortalAuth> {
  if (isLocalAuthMode()) {
    const token = process.env.LOCAL_AUTH_TOKEN?.trim() ?? "";
    return {
      authenticated: token.length > 0,
      accessToken: token.length > 0 ? token : null,
      username: process.env.LOCAL_USERNAME?.trim() || LOCAL_DEFAULT_USERNAME,
      groups: [],
      localMode: true,
    };
  }

  const session = await auth();

  if (session?.error) {
    redirect("/logout?reason=session_expired");
  }

  return {
    authenticated: Boolean(session?.accessToken),
    accessToken: session?.accessToken ?? null,
    username: session?.username ?? session?.user?.name ?? "Signed in",
    groups: session?.groups ?? [],
    localMode: false,
  };
}

export async function getPortalToken(): Promise<string | null> {
  const auth = await getPortalAuth();
  return auth.accessToken;
}
