import type { NextRequest } from "next/server";

import { handlers } from "@/auth";
import { isLocalAuthMode } from "@/lib/auth-mode";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (isLocalAuthMode()) {
    return new Response("Not Found", { status: 404 });
  }
  return handlers.GET(request);
}

export async function POST(request: NextRequest) {
  if (isLocalAuthMode()) {
    return new Response("Not Found", { status: 404 });
  }
  return handlers.POST(request);
}
