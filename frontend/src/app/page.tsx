import { redirect } from "next/navigation";

import { auth } from "@/auth";

export const dynamic = "force-dynamic";
import { isLocalAuthMode } from "@/lib/auth-mode";
import { isPortalMember } from "@/lib/groups";

export default async function Home() {
  if (isLocalAuthMode()) {
    redirect("/dashboard");
  }

  const session = await auth();

  if (session?.error) {
    redirect("/logout?reason=session_expired");
  }

  if (!session) {
    redirect("/login");
  }

  redirect(isPortalMember(session.groups) ? "/dashboard" : "/unauthorized");
}
