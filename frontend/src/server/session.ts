import { redirect } from "next/navigation";

import { isPortalMember } from "@/lib/groups";

import { getPortalAuth } from "./portal-auth";

export type PortalSession = {
  accessToken: string;
  username: string;
  localMode: boolean;
};

export async function requirePortalSession(): Promise<PortalSession> {
  const auth = await getPortalAuth();

  if (!auth.authenticated || !auth.accessToken) {
    redirect("/login");
  }
  if (!auth.localMode && !isPortalMember(auth.groups)) {
    redirect("/unauthorized");
  }

  return {
    accessToken: auth.accessToken,
    username: auth.username,
    localMode: auth.localMode,
  };
}
