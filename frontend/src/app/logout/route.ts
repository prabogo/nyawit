import { NextResponse, type NextRequest } from "next/server";

import { auth, buildEndSessionUrl, signOut } from "@/auth";
import { isLocalAuthMode } from "@/lib/auth-mode";

export const dynamic = "force-dynamic";

async function handleLogout(request: NextRequest) {
  const reason = request.nextUrl.searchParams.get("reason") ?? "signed_out";

  if (!isLocalAuthMode()) {
    const session = await auth();
    const idToken = session?.idToken;

    await signOut({ redirect: false });

    const endSessionUrl = buildEndSessionUrl(idToken);
    if (endSessionUrl) {
      return NextResponse.redirect(endSessionUrl, 303);
    }
  }

  const loginUrl = new URL("/login", request.nextUrl);
  loginUrl.searchParams.set("reason", reason);
  return NextResponse.redirect(loginUrl, 303);
}

export async function GET(request: NextRequest) {
  return handleLogout(request);
}

export async function POST(request: NextRequest) {
  return handleLogout(request);
}