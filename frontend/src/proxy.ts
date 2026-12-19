import { NextResponse, type NextRequest } from "next/server";

import { auth } from "@/auth";
import { isLocalAuthMode } from "@/lib/auth-mode";
import { isPortalMember } from "@/lib/groups";

export async function proxy(request: NextRequest) {
  if (isLocalAuthMode()) {
    return NextResponse.next();
  }

  const session = await auth();

  if (!session) {
    return NextResponse.redirect(new URL("/login", request.nextUrl));
  }

  if (session.error) {
    return NextResponse.redirect(
      new URL("/logout?reason=session_expired", request.nextUrl),
    );
  }

  if (!isPortalMember(session.groups)) {
    return NextResponse.redirect(new URL("/unauthorized", request.nextUrl));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*"],
};
